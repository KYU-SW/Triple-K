"""독립 브라우저 시험용 Flask 서버. 실제 프로젝트 설정을 읽지 않는다."""
import sys
from pathlib import Path
from unittest.mock import patch

from werkzeug.serving import make_server

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app

if __name__ == "__main__":
    project = "demo-first-step"
    config = dict(projectId=project, apiKey="demo-key", appId="demo-app",
                  authDomain=f"{project}.firebaseapp.com")
    with patch.object(app, "firebase_web_config", return_value=config), \
         patch.object(app, "setting", side_effect=lambda name, default="": default):
        server = make_server("127.0.0.1", 0, app.create_app(), threaded=True)
        print(server.server_port, flush=True)
        server.serve_forever()
