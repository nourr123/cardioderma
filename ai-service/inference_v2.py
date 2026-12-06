"""Inférence DermNet v2 pour le service IA (à placer dans ai-service/, à côté de votre main.py)."""
import os, json
from pathlib import Path
import torch, torch.nn as nn
from PIL import Image
from torchvision import transforms
from torchvision.models import efficientnet_v2_s

MODEL_DIR = Path(os.environ.get("MODEL_DIR_V2", Path(__file__).parent / "models" / "v2"))
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"

LEVEL_MSG = {
    2: "Consultez un médecin rapidement.",
    1: "Un avis médical est conseillé.",
    0: "Aucun signe d'alerte détecté par l'outil : soins courants et surveillance. Consultez si cela persiste "
       "plus de 2 semaines, s'aggrave, ou en cas de fièvre, douleur, saignement ou extension rapide.",
}
DISCLAIMER = "Outil d'aide à l'orientation. Ne remplace pas un avis médical."


class TwoHead(nn.Module):
    def __init__(self, n_coarse, n_fine):
        super().__init__()
        m = efficientnet_v2_s(weights=None)
        m.classifier = nn.Identity()
        self.backbone, self.drop = m, nn.Dropout(0.3)
        self.coarse, self.fine = nn.Linear(1280, n_coarse), nn.Linear(1280, n_fine)

    def forward(self, x):
        h = self.drop(self.backbone(x))
        return self.coarse(h), self.fine(h)


# ----- chargement unique au démarrage du service -----
LABELS = json.load(open(MODEL_DIR / "labels_v2.json", encoding="utf-8"))
CFG = json.load(open(MODEL_DIR / "config_v2.json"))
_model = TwoHead(len(LABELS["coarse"]), len(LABELS["fine"]))
_model.load_state_dict(torch.load(MODEL_DIR / CFG["weights"], map_location="cpu"))
_model.to(DEVICE).eval()
_tf = transforms.Compose([transforms.Resize((CFG["img_size"], CFG["img_size"])), transforms.ToTensor(),
                          transforms.Normalize(CFG["mean"], CFG["std"])])
_PARENT = torch.tensor(LABELS["fine_parent"])
_TIER = torch.tensor([LABELS["tier"][c] for c in LABELS["coarse"]])
MODEL_VERSION = "v2"


def _pretty(f):
    return LABELS["fr_fine"].get(f, f.replace("-", " ").capitalize())


@torch.inference_mode()
def predict_image(img: Image.Image, age=None):
    """img : image PIL. age : entier optionnel (si < 2, avis médical au minimum)."""
    x = _tf(img.convert("RGB")).unsqueeze(0).to(DEVICE)
    with torch.autocast(device_type="cuda", dtype=torch.float16, enabled=(DEVICE == "cuda")):
        c1, f1 = _model(x); c2, f2 = _model(torch.flip(x, dims=[3]))
    lc, lf = ((c1 + c2) / 2).float().cpu()[0], ((f1 + f2) / 2).float().cpu()[0]
    pc = (lc / CFG["T_coarse"]).softmax(-1)
    pf = (lf / CFG["T_fine"]).softmax(-1)
    child_sum = torch.zeros_like(pc).index_add_(0, _PARENT, pf)
    joint = pc[_PARENT] * pf / child_sum[_PARENT].clamp_min(1e-9)

    conf, top = pc.max(0)
    level = int(_TIER[top])
    if conf < CFG["conf_thr"]: level = max(level, 1)
    if pc[_TIER == 2].sum() >= CFG["mass_thr"]: level = max(level, 1)
    if age is not None and age < 2: level = max(level, 1)

    fr = LABELS["fr_coarse"]
    order = joint.argsort(descending=True)
    k = order[0].item(); p_top = joint[k].item()
    f_k = LABELS["fine"][k][1]
    coarse_name = fr[LABELS["coarse"][top]]
    if p_top >= CFG["fine_thr"] and f_k != "autres":
        disease, precise = _pretty(f_k), True
    else:
        disease, precise = coarse_name + " (type précis incertain)", False
    alts = []
    for j in order[1:15].tolist():
        c, f = LABELS["fine"][j]
        name = fr[c] if f == "autres" else _pretty(f)
        if name != disease and name not in [a["maladie"] for a in alts]:
            alts.append({"maladie": name, "prob": round(joint[j].item(), 3)})
        if len(alts) == 3: break
    return {
        "maladie": disease, "maladie_precise": precise, "confiance": round(p_top, 3),
        "categorie": coarse_name, "confiance_categorie": round(conf.item(), 3),
        "alternatives": alts, "niveau_orientation": level, "recommandation": LEVEL_MSG[level],
        "avertissement": DISCLAIMER, "model_version": MODEL_VERSION,
    }