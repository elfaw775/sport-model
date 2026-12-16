"""Verified, frozen whole-film encoder shared by the standalone research scripts."""
import hashlib


def checked_graph():
    import onnx
    from backend.models.registry import DINO_SHA256
    from backend.screening import WEIGHTS

    raw = WEIGHTS.read_bytes()
    if hashlib.sha256(raw).hexdigest() != DINO_SHA256:
        raise ValueError("Unexpected encoder export")
    model = onnx.load_model_from_string(raw)
    graph = model.graph
    # Take the 768-D normalized CLS + pooled patches immediately before the
    # fetlock scaler in export_dino_screen.py. Remove that entire head before ORT.
    head = graph.node[-5:]
    if [n.op_type for n in head] != ["Sub", "Div", "MatMul", "Add", "Sigmoid"]:
        raise ValueError("Unexpected classification head")
    if [node.input[1] for node in head[:-1]] != ["mean", "scale", "coef", "intercept"]:
        raise ValueError("Unexpected DINOv2 head parameters")
    return model


def frozen_encoder(*, cuda=False):
    import onnx
    import onnxruntime as ort

    graph_model = checked_graph()
    graph = graph_model.graph
    feature = graph.node[-5].input[0]
    del graph.node[-5:]
    del graph.output[:]
    graph.output.append(onnx.helper.make_tensor_value_info(feature, onnx.TensorProto.DOUBLE, [1, 768]))
    for tensor in list(graph.initializer):
        if tensor.name in {"mean", "scale", "coef", "intercept"}:
            graph.initializer.remove(tensor)
    onnx.checker.check_model(graph_model)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 3
    provider = "CUDAExecutionProvider" if cuda else "CPUExecutionProvider"
    if cuda:
        # Windows can reuse the CUDA and cuDNN DLLs shipped with PyTorch.
        ort.preload_dlls()
        if provider not in ort.get_available_providers():
            raise RuntimeError("CUDA provider unavailable. Install onnxruntime-gpu in the training environment.")
    # Limit differences between CUDA features and the CPU/browser candidate.
    providers = [(provider, {"device_id": 0, "use_tf32": 0})] if cuda else [provider]
    session = ort.InferenceSession(graph_model.SerializeToString(), options, providers=providers)
    session.disable_fallback()
    if session.get_providers()[0] != provider:
        raise RuntimeError(f"Expected {provider}, got {session.get_providers()}")
    return session
