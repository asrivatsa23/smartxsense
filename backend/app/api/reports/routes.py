"""Reports routes backed by forecast history metadata."""

import csv
import io
import json
import logging

from flask import Response, jsonify, request, send_file

from ml_engine.history.forecast_history import ForecastHistoryError

from ...services.app_summary_service import AppSummaryError, get_report, list_reports
from ...services.auth_service import auth_required
from . import reports_bp

logger = logging.getLogger(__name__)


def _error_response(err: AppSummaryError):
    return jsonify({"status": "error", "code": err.code, "message": err.message}), err.code


@reports_bp.get("")
@auth_required()
def reports_list():
    try:
        limit_raw = request.args.get("limit", 20)
        try:
            limit = int(limit_raw)
        except (TypeError, ValueError) as err:
            raise AppSummaryError("Parameter 'limit' must be an integer between 1 and 100") from err

        data = list_reports(domain=request.args.get("domain"), limit=limit)
        return jsonify({"status": "success", "code": 200, "data": data}), 200
    except AppSummaryError as err:
        return _error_response(err)
    except Exception:
        logger.exception("Unhandled error in reports_list")
        return jsonify({"status": "error", "code": 500, "message": "Internal server error"}), 500


@reports_bp.get("/<run_id>")
@auth_required()
def reports_get(run_id: str):
    try:
        data = get_report(run_id)
        return jsonify({"status": "success", "code": 200, "data": data}), 200
    except AppSummaryError as err:
        return _error_response(err)
    except Exception:
        logger.exception("Unhandled error in reports_get for %s", run_id)
        return jsonify({"status": "error", "code": 500, "message": "Internal server error"}), 500


@reports_bp.get("/<run_id>/pdf")
@auth_required()
def reports_pdf(run_id: str):
    """Download a compiled PDF audit report for a forecast run."""
    try:
        from ...services.pdf_report_service import generate_pdf_for_run_id
    except ImportError as err:
        logger.error("PDF report dependencies unavailable: %s", err)
        return jsonify({"status": "error", "code": 500, "message": f"PDF report dependencies unavailable: {err}"}), 500

    try:
        pdf_buffer = generate_pdf_for_run_id(run_id)
        filename = f"SmartXSense_Report_{run_id}.pdf"
        return send_file(
            pdf_buffer,
            mimetype="application/pdf",
            as_attachment=True,
            download_name=filename,
        )
    except (AppSummaryError, ForecastHistoryError) as err:
        code = getattr(err, "code", 400)
        return jsonify({"status": "error", "code": code, "message": str(err)}), code
    except (OSError, ValueError, RuntimeError) as err:
        logger.exception("PDF generation error for %s", run_id)
        return jsonify({"status": "error", "code": 500, "message": f"PDF generation error: {err}"}), 500


@reports_bp.get("/<run_id>/export/<fmt>")
@auth_required()
def reports_export(run_id: str, fmt: str):
    """Export report forecast observations as CSV or full report as JSON."""
    try:
        data = get_report(run_id)
        fmt_clean = fmt.lower().strip()

        if fmt_clean == "json":
            json_text = json.dumps(data, indent=2, default=str)
            return Response(
                json_text,
                mimetype="application/json",
                headers={"Content-Disposition": f"attachment; filename=SmartXSense_Report_{run_id}.json"},
            )
        if fmt_clean == "csv":
            f_data = data.get("forecast_data") or {}
            points = f_data.get("points") or []
            f_type = data.get("forecast_type", "test_evaluation")

            buf = io.StringIO()
            writer = csv.writer(buf)
            if f_type == "test_evaluation":
                writer.writerow(["timestamp", "predicted", "actual", "residual"])
                for pt in points:
                    writer.writerow([
                        pt.get("timestamp", ""),
                        pt.get("predicted", ""),
                        pt.get("actual", ""),
                        pt.get("residual", ""),
                    ])
            else:
                writer.writerow(["timestamp", "predicted"])
                for pt in points:
                    writer.writerow([
                        pt.get("timestamp", ""),
                        pt.get("predicted", ""),
                    ])

            return Response(
                buf.getvalue(),
                mimetype="text/csv",
                headers={"Content-Disposition": f"attachment; filename=SmartXSense_Forecast_{run_id}.csv"},
            )
        return jsonify(
            {"status": "error", "code": 400, "message": f"Unsupported export format '{fmt}'. Supported: 'csv', 'json'"}
        ), 400

    except (AppSummaryError, ForecastHistoryError) as err:
        code = getattr(err, "code", 400)
        return jsonify({"status": "error", "code": code, "message": str(err)}), code
    except (OSError, TypeError, ValueError) as err:
        logger.exception("Export error for %s (%s)", run_id, fmt)
        return jsonify({"status": "error", "code": 500, "message": f"Export error: {err}"}), 500
