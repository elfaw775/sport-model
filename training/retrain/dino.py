"""DINOv2 linear probing. The exported 84-film scaler and head never enter the fit."""
from pathlib import Path

import numpy as np
from PIL import Image

from training.scripts.dino_encoder import checked_graph, frozen_encoder


def features(films):
    from backend.screening import _prepare

    encoder = frozen_encoder(cuda=True)
    values = {}
    for film in films:
        with Image.open(film.path) as image:
            vector = encoder.run(None, {"pixel_values": _prepare(image)})[0][0]
        if vector.shape != (768,) or not np.isclose(np.linalg.norm(vector), 1, atol=1e-5):
            raise ValueError(f"Invalid DINOv2 embedding for {film.key}")
        values[film.key] = vector
    return values


def fit(films, embeddings, dest):
    """Balanced logistic loss with L2 penalty (C=1), unpenalized intercept, float64."""
    import torch
    import torch.nn.functional as nn

    device = torch.device("cuda:0")
    x = torch.as_tensor(np.stack([embeddings[f.key] for f in films]), device=device, dtype=torch.float64)
    y = torch.tensor([bool(f.boxes) for f in films], device=device, dtype=x.dtype)
    if not 0 < y.sum().item() < len(films):
        raise ValueError("DINO training requires positive and negative films")
    mean, scale = x.mean(0), x.std(0, unbiased=False)
    scale = torch.where(scale > 0, scale, 1.)
    x = (x-mean) / scale
    weight = len(films) / (2 * torch.where(y.bool(), y.sum(), len(films)-y.sum()))
    coef = torch.zeros(768, device=device, dtype=x.dtype, requires_grad=True)
    intercept = torch.zeros(1, device=device, dtype=x.dtype, requires_grad=True)
    optimizer = torch.optim.LBFGS([coef, intercept], max_iter=300, line_search_fn="strong_wolfe",
                                  tolerance_grad=1e-7, tolerance_change=1e-12)

    def closure():
        optimizer.zero_grad()
        logits = x @ coef + intercept
        loss = nn.binary_cross_entropy_with_logits(logits, y, weight=weight, reduction="sum")
        objective = loss + .5 * coef.square().sum()
        objective.backward()
        return objective

    optimizer.step(closure)
    loss = closure()
    if not torch.isfinite(loss) or max(t.grad.abs().max().item() for t in (coef, intercept)) > 1e-3:
        raise RuntimeError("DINO head did not converge")
    weights = {"mean": mean, "scale": scale, "coef": coef, "intercept": intercept}
    head = {k: v.detach().cpu().numpy() for k, v in weights.items()}
    np.savez(dest / "head.npz", **head)
    return head


def predict(head, films, embeddings):
    x = np.stack([embeddings[f.key] for f in films])
    logits = ((x-head["mean"]) / head["scale"]) @ head["coef"] + head["intercept"]
    scores = 1 / (1 + np.exp(-np.clip(logits, -700, 700)))
    if not np.isfinite(scores).all():
        raise ValueError("Invalid screening output")
    return {f.key:float(score) for f, score in zip(films, scores, strict=True)}


def export(head, dest: Path, checks, embeddings):
    """Produce a local candidate and check parity with its new head, never edit deployed files."""
    import onnx
    import onnxruntime as ort
    from backend.screening import _prepare

    model = checked_graph()
    replaced = set()
    for tensor in model.graph.initializer:
        if tensor.name in {"mean","scale","coef","intercept"}:
            value = np.asarray(head[tensor.name], dtype=np.float64)
            if tuple(tensor.dims) != value.shape or not np.isfinite(value).all():
                raise ValueError(f"Invalid parameter: {tensor.name}")
            replaced.add(tensor.name)
            tensor.CopyFrom(onnx.numpy_helper.from_array(value, tensor.name))
    if len(replaced) != 4:
        raise ValueError("Incomplete DINOv2 head replacement")
    onnx.checker.check_model(model)
    session = ort.InferenceSession(model.SerializeToString(), providers=["CPUExecutionProvider"])
    expected = predict(head, checks, embeddings)
    for film in checks:
        with Image.open(film.path) as image:
            out, = session.run(["film_score"], {"pixel_values": _prepare(image)})
        if not np.isclose(out.item(), expected[film.key], rtol=1e-4, atol=1e-4):
            raise ValueError(f"ONNX score diverged for {film.key}")
    onnx.save(model, dest / "screening.onnx")
