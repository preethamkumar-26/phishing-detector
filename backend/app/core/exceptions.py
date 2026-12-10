from typing import Any
import uuid

from fastapi import FastAPI, Request, status
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.core.logging import logger

HTTP_422_STATUS = getattr(status, "HTTP_422_UNPROCESSABLE_CONTENT", 422)


def get_correlation_id(request: Request) -> str:
    existing = getattr(getattr(request, "state", None), "correlation_id", None)
    if isinstance(existing, str) and existing:
        return existing
    cid = uuid.uuid4().hex[:12]
    if hasattr(request, "state"):
        request.state.correlation_id = cid
    return cid


def _sanitize_validation_errors(raw_errors: Any) -> list[dict[str, Any]]:
    """Strip input payloads and context values so logs/errors never leak email contents."""
    sanitized: list[dict[str, Any]] = []
    for err in jsonable_encoder(raw_errors) if isinstance(raw_errors, (list, tuple)) else []:
        if not isinstance(err, dict):
            continue
        loc = [
            segment
            for segment in (err.get("loc") or [])
            if isinstance(segment, (str, int))
        ]
        err_type = str(err.get("type") or "validation_error")
        msg = str(err.get("msg") or "Invalid field value.").removeprefix("Value error, ").strip()
        sanitized.append(
            {
                "loc": loc,
                "type": err_type,
                "msg": msg,
            }
        )
    return sanitized


class ModelNotReadyError(Exception):
    def __init__(self, message: str = "Machine learning model is not initialized."):
        self.message = message
        super().__init__(self.message)


class InferenceExecutionError(Exception):
    def __init__(self, message: str = "Failed to execute phishing inference."):
        self.message = message
        super().__init__(self.message)


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(ModelNotReadyError)
    async def model_not_ready_handler(request: Request, exc: ModelNotReadyError):
        cid = get_correlation_id(request)
        logger.error(f"[{cid}] ModelNotReadyError on {request.method} {request.url.path}: {exc.message}")
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            headers={"X-Correlation-ID": cid},
            content={
                "success": False,
                "error": "ModelNotReadyError",
                "code": "SERVICE_UNAVAILABLE",
                "correlation_id": cid,
                "detail": "Analysis service temporarily unavailable.",
            },
        )

    @app.exception_handler(InferenceExecutionError)
    async def inference_error_handler(request: Request, exc: InferenceExecutionError):
        cid = get_correlation_id(request)
        logger.error(f"[{cid}] InferenceExecutionError on {request.method} {request.url.path}: {exc.message}")
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            headers={"X-Correlation-ID": cid},
            content={
                "success": False,
                "error": "InferenceExecutionError",
                "code": "INFERENCE_FAILED",
                "correlation_id": cid,
                "detail": "Failed to execute phishing inference.",
            },
        )

    @app.exception_handler(RequestValidationError)
    async def validation_error_handler(request: Request, exc: RequestValidationError):
        cid = get_correlation_id(request)
        errors = _sanitize_validation_errors(exc.errors())
        content_len = request.headers.get("content-length", "0")
        logger.warning(
            f"[{cid}] Validation error on {request.method} {request.url.path} "
            f"(content_length={content_len}, errors={errors})"
        )
        detail = "Invalid request payload. Ensure email content/body is provided."
        if errors:
            first = errors[0]
            if first.get("type") == "json_invalid":
                detail = "Invalid JSON request body. Ensure Content-Type is application/json and the body is valid JSON."
            elif first.get("msg"):
                detail = str(first["msg"])
        return JSONResponse(
            status_code=HTTP_422_STATUS,
            headers={"X-Correlation-ID": cid},
            content={
                "success": False,
                "error": "ValidationError",
                "code": "REQUEST_VALIDATION_FAILED",
                "correlation_id": cid,
                "detail": detail,
                "validation_errors": errors,
            },
        )

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception):
        cid = get_correlation_id(request)
        logger.exception(f"[{cid}] Unhandled exception on {request.method} {request.url.path}: {type(exc).__name__}")
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            headers={"X-Correlation-ID": cid},
            content={
                "success": False,
                "error": "InternalServerError",
                "code": "INTERNAL_SERVER_ERROR",
                "correlation_id": cid,
                "detail": "An unexpected server error occurred during email analysis.",
            },
        )
