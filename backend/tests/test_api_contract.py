import unittest
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from app.auth import AuthenticatedUser, get_current_user
from app.main import app
from app.services.model_service import ModelService, model_service


SCAN_RESPONSE = {
    "success": True,
    "scan_id": "SCN-12345678",
    "is_phishing": True,
    "verdict": "Malicious",
    "confidence_score": 0.91,
    "risk_score": 91.0,
    "p_phish": 0.91,
    "logits": [2.313634],
    "extracted_features": {
        "url": [0.1, 0.2],
        "structure": [0.3],
        "linguistic": [0.4],
        "text_token_count": 8,
    },
    "indicators": [{"title": "Suspicious link", "severity": "high"}],
    "explainability": {"summary": "Model output"},
}


class AnalyzeApiContractTests(unittest.TestCase):
    def test_versioned_health_route_reports_model_readiness(self) -> None:
        with (
            patch.object(model_service, "load_model"),
            patch.object(model_service, "is_ready", True),
            TestClient(app) as client,
        ):
            response = client.get("/api/v1/health")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "healthy", "model_loaded": True})

    def test_cors_allows_private_network_preflight_from_localhost(self) -> None:
        with (
            patch.object(model_service, "load_model"),
            TestClient(app) as client,
        ):
            response = client.options(
                "/api/v1/analyze",
                headers={
                    "Origin": "http://localhost:3000",
                    "Access-Control-Request-Method": "POST",
                    "Access-Control-Request-Headers": "content-type,authorization",
                    "Access-Control-Request-Private-Network": "true",
                },
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers.get("access-control-allow-origin"), "http://localhost:3000")
        self.assertEqual(response.headers.get("access-control-allow-private-network"), "true")

    def test_cors_does_not_allow_unlisted_origin(self) -> None:
        with (
            patch.object(model_service, "load_model"),
            TestClient(app) as client,
        ):
            response = client.options(
                "/api/v1/analyze",
                headers={
                    "Origin": "https://untrusted.example",
                    "Access-Control-Request-Method": "POST",
                    "Access-Control-Request-Headers": "content-type,authorization",
                },
            )

        self.assertEqual(response.status_code, 400)
        self.assertIsNone(response.headers.get("access-control-allow-origin"))

    def test_unsupported_media_type_returns_415(self) -> None:
        with (
            patch.object(model_service, "load_model"),
            TestClient(app) as client,
        ):
            res_text = client.post(
                "/api/v1/analyze",
                headers={"Content-Type": "text/plain"},
                content="raw plain email body",
            )
            res_multipart = client.post(
                "/api/v1/analyze",
                files={"file": ("sample.eml", b"Subject: Hi\n\nBody", "message/rfc822")},
            )

        self.assertEqual(res_text.status_code, 415)
        self.assertEqual(res_text.json()["code"], "UNSUPPORTED_MEDIA_TYPE")
        self.assertIn("correlation_id", res_text.json())
        self.assertEqual(res_multipart.status_code, 415)
        self.assertEqual(res_multipart.json()["code"], "UNSUPPORTED_MEDIA_TYPE")

    def test_validation_error_sanitizes_email_inputs_and_handles_double_encoded_json(self) -> None:
        sensitive_secret = "SECRET-OTP-994812"
        mock_user = AuthenticatedUser(
            id="contract-test-user-id",
            email="analyst@phishintel.test",
            role="authenticated",
            token="contract-mock-token",
        )
        app.dependency_overrides[get_current_user] = lambda: mock_user
        try:
            with (
                patch.object(model_service, "load_model"),
                patch.object(model_service, "predict") as predict,
                TestClient(app) as client,
            ):
                res_blank = client.post(
                    "/api/v1/analyze",
                    headers={"Authorization": "Bearer contract-mock-token"},
                    json={"content": "   ", "sender": f"user+{sensitive_secret}@example.test"},
                )
                res_double = client.post(
                    "/api/v1/analyze",
                    headers={
                        "Content-Type": "application/json",
                        "Authorization": "Bearer contract-mock-token",
                    },
                    content=f'"\\"{sensitive_secret}\\""',
                )
        finally:
            app.dependency_overrides.clear()

        predict.assert_not_called()
        for res in (res_blank, res_double):
            self.assertEqual(res.status_code, 422)
            body = res.json()
            self.assertEqual(body["code"], "REQUEST_VALIDATION_FAILED")
            self.assertTrue(body.get("correlation_id"))
            self.assertEqual(res.headers.get("x-correlation-id"), body["correlation_id"])
            self.assertNotIn(sensitive_secret, res.text)
            for err in body["validation_errors"]:
                self.assertNotIn("input", err)

    def test_model_unavailable_returns_503_without_fake_safe_result(self) -> None:
        mock_user = AuthenticatedUser(
            id="contract-test-user-id",
            email="analyst@phishintel.test",
            role="authenticated",
            token="contract-mock-token",
        )
        app.dependency_overrides[get_current_user] = lambda: mock_user
        try:
            with (
                patch.object(model_service, "load_model"),
                patch.object(model_service, "is_ready", False),
                TestClient(app) as client,
            ):
                response = client.post(
                    "/api/v1/analyze",
                    headers={"Authorization": "Bearer contract-mock-token"},
                    json={"content": "Verify account urgently"},
                )
        finally:
            app.dependency_overrides.clear()

        self.assertEqual(response.status_code, 503)
        body = response.json()
        self.assertEqual(body["code"], "SERVICE_UNAVAILABLE")
        self.assertFalse(body["success"])
        self.assertNotIn("p_phish", body)

    def test_inference_error_returns_safe_500_envelope(self) -> None:
        from app.core.exceptions import InferenceExecutionError

        mock_user = AuthenticatedUser(
            id="contract-test-user-id",
            email="analyst@phishintel.test",
            role="authenticated",
            token="contract-mock-token",
        )
        app.dependency_overrides[get_current_user] = lambda: mock_user
        try:
            with (
                patch.object(model_service, "load_model"),
                patch.object(model_service, "is_ready", True),
                patch.object(
                    model_service,
                    "predict",
                    side_effect=InferenceExecutionError("C:\\secret\\path\\crash"),
                ),
                TestClient(app) as client,
            ):
                response = client.post(
                    "/api/v1/analyze",
                    headers={"Authorization": "Bearer contract-mock-token"},
                    json={"content": "Valid test message body"},
                )
        finally:
            app.dependency_overrides.clear()

        self.assertEqual(response.status_code, 500)
        body = response.json()
        self.assertEqual(body["code"], "INFERENCE_FAILED")
        self.assertNotIn("C:\\secret\\path", response.text)

    def test_analyze_returns_standard_scan_response_for_frontend_aliases(self) -> None:
        mock_user = AuthenticatedUser(
            id="contract-test-user-id",
            email="analyst@phishintel.test",
            role="authenticated",
            token="contract-mock-token",
        )
        app.dependency_overrides[get_current_user] = lambda: mock_user
        try:
            with (
                patch.object(model_service, "load_model"),
                patch.object(model_service, "is_ready", True),
                patch.object(model_service, "predict", return_value=SCAN_RESPONSE) as predict,
                patch("app.api.routes.get_user_supabase_client") as mock_user_client_factory,
                TestClient(app) as client,
            ):
                mock_table = mock_user_client_factory.return_value.table.return_value
                mock_table.upsert.return_value.execute.return_value = MagicMock(data=[])
                response = client.post(
                    "/api/v1/analyze",
                    headers={"Authorization": "Bearer contract-mock-token"},
                    json={
                        "body": "Email body",
                        "subject": "Email subject",
                        "from": "sender@example.test",
                        "replyTo": "reply@example.test",
                        "urls": ["https://example.test"],
                        "headers": "X-Source: client",
                    },
                )

            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json(), SCAN_RESPONSE)
        finally:
            app.dependency_overrides.clear()
        self.assertEqual(
            set(response.json()),
            {
                "success",
                "scan_id",
                "is_phishing",
                "verdict",
                "confidence_score",
                "risk_score",
                "p_phish",
                "logits",
                "extracted_features",
                "indicators",
                "explainability",
            },
        )
        predict.assert_called_once_with(
            text="Email body",
            subject="Email subject",
            sender="sender@example.test",
            reply_to="reply@example.test",
            urls=["https://example.test"],
            headers="X-Source: client",
        )


class ModelServiceEmailTextTests(unittest.TestCase):
    def test_deberta_config_preserves_checkpoint_architecture_options(self) -> None:
        config = ModelService._create_encoder_config()

        self.assertEqual(config.position_buckets, 256)
        self.assertEqual(config.norm_rel_ebd, "layer_norm")
        self.assertTrue(config.share_att_key)

    def test_existing_body_urls_are_not_appended_twice(self) -> None:
        body = "Visit https://example.test/path."

        result = ModelService._email_text(
            body,
            "",
            ["https://example.test/path", "https://second.example.test"],
        )

        self.assertEqual(
            result,
            f"{body}\nhttps://second.example.test",
        )


if __name__ == "__main__":
    unittest.main()
