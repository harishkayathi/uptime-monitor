# Uptime Monitor

A lightweight full-stack uptime monitoring app. Periodically pings registered URLs and displays live up/down status with response times.

---

## 1-Line Setup

```bash
docker compose up --build
```

- **Frontend:** http://localhost:3000  
- **Backend API:** http://localhost:8000  
- **API Docs:** http://localhost:8000/docs

---

## Testing Steps

### Add a healthy URL (should show UP)
```bash
curl -X POST http://localhost:8000/urls \
  -H "Content-Type: application/json" \
  -d '{"url": "https://example.com", "label": "Example (healthy)"}'
```

### Add a broken URL (should show DOWN)
```bash
curl -X POST http://localhost:8000/urls \
  -H "Content-Type: application/json" \
  -d '{"url": "https://this-domain-does-not-exist-xyz.com", "label": "Broken URL"}'
```

Each URL is pinged immediately on registration. Open http://localhost:3000 to see live results. The dashboard auto-refreshes every 15 seconds; background pings run every 60 seconds.

You can also trigger an immediate ping via:
```bash
curl -X POST http://localhost:8000/ping-now
```

---

## Architecture

```
┌─────────────────────────────────────────────────┐
│                  Docker Compose                  │
│                                                  │
│  ┌──────────────┐       ┌──────────────────────┐ │
│  │   Frontend   │       │       Backend        │ │
│  │  React SPA   │──────▶│   FastAPI + SQLite   │ │
│  │  nginx:80    │       │   uvicorn:8000       │ │
│  └──────────────┘       └──────────┬───────────┘ │
│                                    │              │
│                          ┌─────────▼──────────┐  │
│                          │   SQLite Volume     │  │
│                          │   /app/data/        │  │
│                          └────────────────────┘  │
└─────────────────────────────────────────────────┘
```

- **Backend:** Python / FastAPI. APScheduler runs a background job every 60 seconds to ping all registered URLs using `httpx`. Results (status, HTTP code, response time, timestamp) stored in SQLite.
- **Frontend:** React SPA served via nginx. Polls the backend every 15 seconds. Instant feedback on URL add.
- **Storage:** SQLite persisted via a named Docker volume (`uptime-data`).

---

## Deployment Sketch (AWS)

A minimal Terraform snippet to deploy this on AWS ECS Fargate:

```hcl
# main.tf — Uptime Monitor on AWS ECS Fargate (MVP sketch)

provider "aws" {
  region = "us-east-1"
}

resource "aws_ecs_cluster" "main" {
  name = "uptime-monitor"
}

resource "aws_ecs_task_definition" "backend" {
  family                   = "uptime-backend"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = "256"
  memory                   = "512"

  container_definitions = jsonencode([{
    name  = "backend"
    image = "<your-ecr-repo>/uptime-backend:latest"
    portMappings = [{ containerPort = 8000 }]
    mountPoints = [{
      sourceVolume  = "uptime-data"
      containerPath = "/app/data"
    }]
  }])

  volume {
    name = "uptime-data"
    efs_volume_configuration {
      file_system_id = aws_efs_file_system.data.id
    }
  }
}

resource "aws_efs_file_system" "data" {
  tags = { Name = "uptime-monitor-data" }
}

resource "aws_ecs_service" "backend" {
  name            = "backend"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.backend.arn
  desired_count   = 1
  launch_type     = "FARGATE"

  network_configuration {
    subnets          = ["<your-subnet-id>"]
    security_groups  = ["<your-sg-id>"]
    assign_public_ip = true
  }
}

# Frontend: build React app, upload to S3, serve via CloudFront
resource "aws_s3_bucket" "frontend" {
  bucket = "uptime-monitor-frontend"
}

resource "aws_cloudfront_distribution" "frontend" {
  # ... standard S3-backed CloudFront config
  # Point REACT_APP_API_URL at the ALB/ECS backend service
}
```

**Topology summary:**
- Backend → ECS Fargate (single task, ~$5–10/mo), SQLite on EFS for persistence
- Frontend → S3 + CloudFront (essentially free at MVP scale)
- For multi-region or HA: replace SQLite with RDS Postgres, add an ALB in front of ECS

---

## API Reference

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/urls` | List all URLs with latest check |
| `POST` | `/urls` | Register a new URL |
| `DELETE` | `/urls/{id}` | Remove a URL |
| `GET` | `/urls/{id}/history` | Last N checks for a URL |
| `POST` | `/ping-now` | Trigger immediate ping of all URLs |
| `GET` | `/health` | Health check |

Full interactive docs at http://localhost:8000/docs
