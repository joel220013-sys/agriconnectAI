"""Optional image check for produce photos (OpenCV).

A transparent, rule-based estimate — NOT a trained model: it measures colour
uniformity, dark blemish area and photo sharpness, and suggests a grade the
farmer can accept or change. Helps "maintain accurate product information".
"""
import cv2
import numpy as np
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile

from ..auth import User, current_user

router = APIRouter(prefix="/quality", tags=["quality"])


@router.post("/grade")
async def grade(image: UploadFile = File(...), _: User = Depends(current_user)):
    raw = await image.read()
    if len(raw) > 8 * 1024 * 1024:
        raise HTTPException(413, "Image too large (max 8 MB)")
    img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(400, "Could not read image")
    return grade_image(img)


def grade_image(img) -> dict:
    h, w = img.shape[:2]
    scale = 512 / max(h, w)
    img = cv2.resize(img, (int(w * scale), int(h * scale))) if scale < 1 else img

    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    # produce mask: reasonably saturated, not too dark/bright (ignores sky, white sheets, shadows)
    mask = cv2.inRange(hsv, (0, 50, 40), (180, 255, 250))
    coverage = float(mask.mean() / 255)
    if coverage < 0.15:
        return {"grade": None, "confidence": "low",
                "message": "Produce not clearly visible. Take a closer photo in daylight."}

    hues = hsv[..., 0][mask > 0].astype(float)
    # circular hue spread (hue wraps at 180)
    ang = hues * np.pi / 90
    uniformity = float(np.hypot(np.cos(ang).mean(), np.sin(ang).mean()))   # 1 = one colour
    dark = cv2.inRange(hsv, (0, 0, 0), (180, 255, 55))
    blemish = float((dark & cv2.dilate(mask, np.ones((5, 5), np.uint8))).mean() / 255) / coverage
    sharp = float(cv2.Laplacian(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), cv2.CV_64F).var())
    if sharp < 15:   # no visible detail: colour alone would give a misleading (often perfect) grade
        return {"grade": None, "confidence": "low",
                "message": "Photo is too blurry to grade. Hold the phone steady, move closer and take it again.",
                "metrics": {"sharpness": round(sharp), "produce_coverage": round(coverage, 2)}}

    score = 100 * (0.6 * uniformity + 0.4 * max(0.0, 1 - blemish * 5))
    grade_ = "A" if score >= 80 else "B" if score >= 62 else "C"
    tips = []
    if sharp < 60:
        tips.append("Photo is blurry — hold the phone steady.")
    if blemish > 0.08:
        tips.append("Dark spots visible — sorting out damaged produce can raise your grade and price.")
    if uniformity < 0.7:
        tips.append("Mixed colours/ripeness — grading by size and ripeness attracts higher bids.")
    return {"grade": grade_, "score": round(score), "confidence": "medium" if sharp >= 60 else "low",
            "metrics": {"colour_uniformity": round(uniformity, 2), "blemish_ratio": round(blemish, 3),
                        "sharpness": round(sharp), "produce_coverage": round(coverage, 2)},
            "tips": tips, "method": "OpenCV colour/blemish heuristic (suggestion only)"}
