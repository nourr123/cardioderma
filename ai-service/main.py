import io
from typing import Optional

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image, UnidentifiedImageError

from inference_v2 import predict_image, DEVICE, LABELS, MODEL_VERSION, DISCLAIMER

MAX_BYTES = 10 * 1024 * 1024

REASONS = {
    2: "Pathologie nécessitant un avis médical rapide",
    1: "Avis médical conseillé (confiance faible ou pathologie grave non exclue)",
    0: "Aucun signe d'alerte détecté : soins courants et surveillance",
}

app = FastAPI(title="CardioDerma AI")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173", "http://127.0.0.1:5173",
        "http://localhost:5174", "http://127.0.0.1:5174",
        # "https://votre-site.com",   # <- ajoutez votre domaine en production
    ],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health():
    return {"status": "ok", "model": MODEL_VERSION, "classes": len(LABELS["fine"]), "device": str(DEVICE)}


@app.post("/predict")
async def predict(file: UploadFile = File(...), age: Optional[int] = Form(None)):
    data = await file.read()
    if len(data) > MAX_BYTES:
        raise HTTPException(status_code=413, detail="Image trop lourde (max 10 Mo)")
    try:
        img = Image.open(io.BytesIO(data)).convert("RGB")
    except (UnidentifiedImageError, OSError):
        raise HTTPException(status_code=400, detail="Image invalide ou corrompue")

    r = await run_in_threadpool(predict_image, img, age)
    level = r["niveau_orientation"]

    # top3 au même format qu'avant : [{"class", "prob"}], le 1er est la prédiction principale
    top3 = [{"class": r["maladie"], "prob": r["confiance"]}] + [
        {"class": a["maladie"], "prob": a["prob"]} for a in r["alternatives"][:2]
    ]

    return {
        # --- champs identiques à l'ancienne API (le site continue de fonctionner) ---
        "prediction": r["maladie"],
        "confidence": r["confiance"],
        "top3": top3,
        "recommendation": "consultation" if level >= 1 else "conseil",
        "reason": REASONS[level],
        "disclaimer": DISCLAIMER,
        # --- nouveaux champs ---
        "level": level,                              # 2 rouge, 1 orange, 0 vert
        "message": r["recommandation"],
        "category": r["categorie"],
        "category_confidence": r["confiance_categorie"],
        "precise": r["maladie_precise"],
        "model_version": MODEL_VERSION,
    }