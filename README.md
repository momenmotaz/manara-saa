# Manara Bistro (manara-saa) — Multi-AZ Restaurant Web Application on AWS

**AWS Solutions Architect – Associate (SAA) · EC2-Based Multi-AZ Reference Architecture**

> [النسخة العربية (README.ar.md)](README.ar.md)

**Manara Bistro** is a Mediterranean coastal restaurant web application built with **Express** and **PostgreSQL**, deployed on a production-style, Multi-AZ **Amazon Web Services (AWS)** architecture across two Availability Zones (`us-east-1a` and `us-east-1b`).

All application compute (`Amazon EC2` inside an `Auto Scaling Group`) and relational storage (`Amazon RDS PostgreSQL Multi-AZ`) run inside isolated **private subnets**, behind **Amazon Route 53** *(optional)*, **Amazon CloudFront**, **AWS WAFv2**, and a Multi-AZ **Application Load Balancer (ALB)**. Administrative access is completely bastion-free via **AWS Systems Manager Session Manager**, with full observability through **Amazon CloudWatch** and **Amazon SNS**.

> **Infrastructure Lineage Note:** `manara-saa` is a standalone clone of the `AWS-SAA` Multi-AZ architecture project. The underlying Terraform Infrastructure as Code blueprint ([`infra/terraform/`](infra/terraform/)), deployment scripts ([`scripts/`](scripts/)), and architecture diagrams ([`docs/`](docs/)) are preserved unchanged from the `AWS-SAA` reference architecture, while [`app/`](app/) has been replaced with **Manara Bistro** (`manara-bistro-web`). As a result, Terraform default resource identifiers and naming prefixes (such as `project_name = "cloudpulse"`, `db_name = "cloudpulse"`, `db_username = "cloudpulse_admin"`, KMS alias `alias/cloudpulse-prod`, and `/etc/cloudpulse.env`) remain unchanged unless overridden via `terraform.tfvars` / `var.project_name`.

---

## Application Highlights (Manara Bistro)

- **Dynamic Menu Browsing:** Browse Mediterranean coastal dishes with interactive category filtering (`Starters`, `Mains`, `Desserts`, `Drinks`).
- **Interactive Table Reservations:** Submit validated bookings persisted in Multi-AZ **RDS PostgreSQL**, with automatic in-memory fallback for zero-dependency local development.
- **Live Confirmed Reservations Feed:** Displays the 20 most recent confirmed bookings along with the specific **EC2 Instance ID** and **Availability Zone** that processed each request.
- **AWS Multi-AZ Live Runtime Status Strip:** Surfaces real-time runtime telemetry (`EC2 Instance ID`, `Availability Zone`, `Database Tier`, `Total Visits`, menu item count, and reservation count).
- **S3 Artifact Bundle Contract Preserved:** Packaged as `manara-bistro-web` with the exact **5 runtime files** synced by Terraform (`package.json`, `package-lock.json`, `server.js`, `public/index.html`, `public/styles.css`) plus local tests in `test/server.test.js`.

---

## Solution Architecture Diagram

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture-dark.png">
  <img src="docs/architecture.png" alt="Manara Bistro (manara-saa) AWS Multi-AZ Architecture Diagram with official AWS icons and VPC CIDRs" width="100%">
</picture>

> The diagrams depict the preserved `AWS-SAA` Multi-AZ reference infrastructure that hosts Manara Bistro.

- **Editable Source (diagrams.net / draw.io):** [`docs/architecture.drawio`](docs/architecture.drawio)
- **Interactive Offline Preview (Light/Dark HTML):** [`docs/architecture.html`](docs/architecture.html)
- **High-Resolution PNGs:** [`docs/architecture.png`](docs/architecture.png) (Light) · [`docs/architecture-dark.png`](docs/architecture-dark.png) (Dark)

---

## Application API & Database Schema

### HTTP Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/` | Serves the Manara Bistro restaurant frontend HTML (`public/index.html`) |
| `GET` | `/static/styles.css` | Serves the stylesheet (`public/styles.css`) cached at the CloudFront edge |
| `GET` | `/health` | ALB Target Group health check (`SELECT 1` against RDS; returns sanitized HTTP `503` on error) |
| `GET` | `/api/status` | Returns IMDSv2 instance metadata, `page_visits` counter, menu count, and reservation count |
| `GET` | `/api/menu` | Lists menu items with optional `?category=` filter (`Starters`, `Mains`, `Desserts`, `Drinks`) |
| `GET` | `/api/reservations` | Returns the most recent **20** confirmed reservations with instance ID and AZ |
| `POST` | `/api/reservations` | Validates and creates a new reservation (`guestName`, `partySize` 1–12, `reservationDate` `YYYY-MM-DD`, `timeSlot`, optional `specialRequest`) |

### PostgreSQL Schema & Concurrency Safety

Schema initialization runs on application startup inside PostgreSQL advisory lock **`pg_advisory_lock(84729103)`** so multiple EC2 instances booting simultaneously do not race on DDL statements.

| Table | Responsibility |
|---|---|
| `menu_items` | Seeded catalog of Mediterranean coastal dishes across `Starters`, `Mains`, `Desserts`, and `Drinks` |
| `reservations` | Confirmed table reservations (`guestName`, `partySize`, `reservationDate`, `timeSlot`, optional `specialRequest`, plus handling EC2 metadata) |
| `page_visits` | Persistent visit counter updated and queried via `/api/status` |

- **Local In-Memory Fallback:** When running locally without a PostgreSQL connection, the Express server automatically falls back to an in-memory store for development and previewing.

---

## Implemented vs. Optional Components

| Component | Status | Notes |
|---|---|---|
| **Multi-AZ VPC (`10.0.0.0/16`), 6 Subnets, IGW, 2x NAT GW, S3 VPC Endpoint, DB NACL** | **Implemented** | Core network deployed unconditionally in Terraform |
| **KMS CMK + Private Versioned S3 Artifact Bucket** | **Implemented** | Encrypts RDS storage, Secrets Manager secret, EBS volumes, and EC2 app releases (`manara-bistro-web`) |
| **ALB + Regional WAFv2 + Origin Protection (`X-CloudFront-Verify` + Prefix List)** | **Implemented** | Prevents direct-to-ALB bypass at both Security Group and ALB Listener levels |
| **EC2 Launch Template (`IMDSv2`) + ASG + Express/PostgreSQL App (`systemd`)** | **Implemented** | Pulls immutable 5-file S3 release, installs deps via `npm ci --omit=dev`, checks `/health` |
| **RDS PostgreSQL 16 Multi-AZ + Secrets Manager** | **Implemented** | Primary + synchronous Standby, `pg_advisory_lock(84729103)` DDL, TLS CA bundle verification |
| **Systems Manager Session Manager + CloudWatch Dashboard & 3 Alarms + SNS Topic** | **Implemented** | Zero-SSH admin access and automated scaling/alerting |
| **CloudFront Default HTTPS (`*.cloudfront.net`)** | **Implemented** | Works out-of-the-box without a custom domain |
| **Route 53 Alias + Edge Health Check + Custom ACM Certificates** | **Optional** | Enabled when `domain_name`, `hosted_zone_id`, and `cloudfront_acm_certificate_arn` (`us-east-1`) are supplied; `alb_acm_certificate_arn` enables end-to-end HTTPS origin |
| **SNS Email Subscription** | **Optional** | Created when `alert_email` is provided (requires email confirmation click) |

---

## Resource-to-Terraform-File Mapping

| AWS Resources / Responsibility | Terraform File |
|---|---|
| Provider (`~> 5.70`), default tags, AZ & AL2023 AMI lookups | [`infra/terraform/main.tf`](infra/terraform/main.tf) |
| Input variables & ARN/CIDR validation rules (default `project_name = "cloudpulse"`) | [`infra/terraform/variables.tf`](infra/terraform/variables.tf) |
| VPC, Public/Private App/Private DB Subnets, IGW, 2x NAT Gateways, Route Tables, DB NACL | [`infra/terraform/vpc.tf`](infra/terraform/vpc.tf) |
| KMS CMK (`alias/cloudpulse-prod`), DB Subnet Group, Multi-AZ RDS PostgreSQL 16 + Secrets Manager | [`infra/terraform/rds.tf`](infra/terraform/rds.tf) |
| Private versioned KMS-encrypted S3 artifact bucket (5-file `app/` bundle), TLS bucket policy, lifecycle rule, S3 Gateway Endpoint | [`infra/terraform/s3_artifacts.tf`](infra/terraform/s3_artifacts.tf) |
| ALB (`alb-sg`), App (`app-sg`), DB (`db-sg`) Security Groups, CloudFront prefix list, Least-Privilege EC2 IAM Role | [`infra/terraform/security.tf`](infra/terraform/security.tf) |
| Multi-AZ ALB, Target Group (`/health`), HTTP/HTTPS Listeners, `X-CloudFront-Verify` rules, Regional WAFv2 Web ACL | [`infra/terraform/alb_waf.tf`](infra/terraform/alb_waf.tf) |
| EC2 Launch Template (`IMDSv2`, encrypted `gp3` EBS), ASG (`min=2`, `desired=2`, `max=6`), Target Tracking & Step Scaling | [`infra/terraform/compute_asg.tf`](infra/terraform/compute_asg.tf) |
| EC2 bootstrap script (`aws s3 sync`, `npm ci --omit=dev`, RDS CA bundle, `Secrets Manager -> /etc/cloudpulse.env`, `systemd`) | [`infra/terraform/user_data.sh`](infra/terraform/user_data.sh) |
| CloudFront Distribution (`/static/*` cached, dynamic uncached, `X-CloudFront-Verify`), optional Route 53 Alias & Health Check | [`infra/terraform/edge_dns.tf`](infra/terraform/edge_dns.tf) |
| CloudWatch Dashboard, 3 Metric Alarms (`EC2 CPU`, `ALB 5xx`, `RDS CPU`), SNS Topic & Email Subscription | [`infra/terraform/observability.tf`](infra/terraform/observability.tf) |
| Stack outputs (endpoints, bucket, ASG, RDS, KMS, alarms) | [`infra/terraform/outputs.tf`](infra/terraform/outputs.tf) |

---

## VPC & Subnet CIDR Design

| Tier | Availability Zone A (`us-east-1a`) | Availability Zone B (`us-east-1b`) | Route Table / Internet Access |
|---|---|---|---|
| **VPC** | `10.0.0.0/16` | `10.0.0.0/16` | DNS hostnames & resolution enabled |
| **Public Subnets** | `10.0.1.0/24` | `10.0.2.0/24` | `0.0.0.0/0 -> Internet Gateway` (ALB + NAT Gateways) |
| **Private App Subnets** | `10.0.11.0/24` | `10.0.12.0/24` | `0.0.0.0/0 -> Same-AZ NAT Gateway` + S3 Gateway Endpoint (EC2 ASG) |
| **Private DB Subnets** | `10.0.21.0/24` | `10.0.22.0/24` | Local VPC route only — **zero internet egress** (RDS Multi-AZ) |

---

## Repository Structure

```text
manara-saa/
├── README.md                      # Architecture & Manara Bistro guide (English)
├── README.ar.md                   # Arabic overview & deployment guide
├── LICENSE                        # MIT License
├── docs/                          # Preserved AWS-SAA reference diagrams
│   ├── architecture.png           # Official AWS icon diagram (Light theme, 2x)
│   ├── architecture-dark.png      # Official AWS icon diagram (Dark theme, 2x)
│   ├── architecture.html          # Self-contained interactive HTML diagram
│   └── architecture.drawio        # Editable draw.io XML with embedded AWS icons
├── app/                           # Manara Bistro (`manara-bistro-web`)
│   ├── package.json               # [S3 bundle 1/5] Express + pg manifest & test script
│   ├── package-lock.json          # [S3 bundle 2/5] Locked dependency tree for `npm ci`
│   ├── server.js                  # [S3 bundle 3/5] API routes, advisory lock, RDS/memory fallback
│   ├── public/
│   │   ├── index.html             # [S3 bundle 4/5] Restaurant UI (menu, booking form, live feed)
│   │   └── styles.css             # [S3 bundle 5/5] Coastal stylesheet cached by CloudFront
│   └── test/
│       └── server.test.js         # Local Node unit/integration tests (excluded from S3 bundle)
├── infra/
│   └── terraform/                 # Unchanged modular Terraform IaC from AWS-SAA
└── scripts/
    ├── deploy.sh                  # Preflight + terraform plan + confirmed apply (or --simulate)
    ├── verify.sh                  # Live AWS CLI + HTTP verification (or --simulate mock mode)
    ├── simulate-load.sh           # Live CloudFront concurrency test (or --simulate walkthrough)
    └── destroy.sh                 # Confirmed terraform destroy (or --simulate mock teardown)
```

> **Bundle Contract:** Keep **zero extra runtime files** inside `app/`. Both [`infra/terraform/s3_artifacts.tf`](infra/terraform/s3_artifacts.tf) and [`scripts/deploy.sh`](scripts/deploy.sh) expect and hash exactly the 5 runtime files (`package.json`, `package-lock.json`, `server.js`, `public/index.html`, `public/styles.css`) and reject sensitive files such as `.env*`, `*.pem`, or `*.key`.

---

## Key Architectural & Security Decisions

1. **Canonical Traffic Flow (`Route 53 -> CloudFront -> WAFv2 -> ALB -> EC2 -> RDS`):**
   - Route 53 Alias points to CloudFront (not directly to the ALB) so every request benefits from global edge caching (`/static/*`) and HTTPS termination.
   - Direct ALB bypass is blocked in two layers: `alb-sg` accepts ingress only from the AWS-managed `com.amazonaws.global.cloudfront.origin-facing` prefix list on the active origin port, and ALB listener rules require the shared `X-CloudFront-Verify` custom header (returning `HTTP 403` otherwise).
   - **Why `REGIONAL` WAFv2 on ALB:** Keeping WAFv2 in `REGIONAL` scope allows deploying the stack into **any** AWS region (whereas `CLOUDFRONT` scope restricts Web ACLs to `us-east-1`). Rate limiting uses `FORWARDED_IP` (`X-Forwarded-For`) so limits apply per real client IP rather than per CloudFront POP.
2. **Immutable Versioned S3 Application Delivery (5-File Bundle):**
   - Terraform hashes the 5 runtime files in `app/` into a content-addressed release prefix (`releases/<sha256-16>/`) in a private, KMS-encrypted, versioned S3 bucket (`force_destroy = true`).
   - EC2 instances pull their release over a zero-cost **S3 Gateway VPC Endpoint**, run `npm ci --omit=dev` against `package-lock.json`, fetch RDS credentials from **Secrets Manager** into `/etc/cloudpulse.env` (`chmod 640`), download the official AWS RDS global CA bundle (`rds-global-bundle.pem`), and run `app/server.js` under `systemd`.
3. **Concurrent Schema Safety & Sanitized Health Checks:**
   - Multiple EC2 instances booting simultaneously serialize creation and seeding of `menu_items`, `reservations`, and `page_visits` using PostgreSQL advisory lock **`pg_advisory_lock(84729103)`**.
   - `/health` verifies live RDS connectivity (`SELECT 1`) and returns HTTP `503` with a sanitized response on errors (never exposing DB hostnames, credentials, or stack traces).
4. **Encryption in Transit (End-to-End TLS):**
   - **Users → CloudFront:** Always **HTTPS (`TLSv1.2+`)** via `redirect-to-https`.
   - **CloudFront → ALB:** **HTTPS (`https-only`, `ELBSecurityPolicy-TLS13-1-2-2021-06`)** when `alb_acm_certificate_arn` (in `var.aws_region`) is provided. Falls back to HTTP (`port 80`) **only** in lab/demo deployments without an ACM certificate.
   - **EC2 → RDS PostgreSQL:** Always **TLS (`SSL`)** verified against AWS's RDS global CA bundle.
5. **XSS-Safe DOM Rendering & Input Validation:**
   - Reservation submissions (`POST /api/reservations`) are validated server-side (`guestName`, `partySize` 1–12, `reservationDate` `YYYY-MM-DD`, `timeSlot`, optional `specialRequest`).
   - Dynamic guest names, special requests, menu fields, and runtime metadata are rendered safely in the frontend using XSS-safe DOM APIs (avoiding unsafe raw HTML injection).

---

## Local Validation & App Tests

```bash
# 1. Install production dependencies and run Node.js unit/HTTP tests (no AWS account required)
cd app && npm ci --omit=dev && npm test && cd ..

# 2. Validate shell scripts & Terraform formatting/syntax
bash -n scripts/*.sh infra/terraform/user_data.sh
terraform -chdir=infra/terraform fmt -check -recursive
terraform -chdir=infra/terraform init -backend=false
terraform -chdir=infra/terraform validate

# 3. Optional: walk through offline MOCK simulation (clearly labeled simulated; creates NO AWS resources)
./scripts/deploy.sh --simulate --region us-east-1
./scripts/verify.sh --simulate
./scripts/simulate-load.sh --simulate
./scripts/destroy.sh --simulate
```

---

## Live AWS Deployment, Verification & Cleanup

**Prerequisites:** AWS CLI v2 configured (`aws sts get-caller-identity` succeeds), Terraform `>= 1.6.0`, `jq`, and `python3` (used by `scripts/deploy.sh` to verify the release bundle hash).

```bash
# 1. Review execution plan first (no resources created)
./scripts/deploy.sh --region us-east-1 --plan-only

# 2. Deploy interactively (runs preflight checks, shows cost warning, prompts 'yes' after plan)
./scripts/deploy.sh --region us-east-1 --env prod --email ops-alerts@example.com

# Optional Production HTTPS + Custom Domain (CF cert MUST be in us-east-1; ALB cert in --region)
./scripts/deploy.sh \
  --region us-east-1 \
  --domain manara.example.com \
  --zone-id Z0123456789EXAMPLE \
  --alb-cert-arn arn:aws:acm:us-east-1:123456789012:certificate/xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx \
  --cf-cert-arn arn:aws:acm:us-east-1:123456789012:certificate/yyyyyyyy-yyyy-yyyy-yyyy-yyyyyyyyyyyy

# 3. Verify live AWS resources (CloudFront Deployed, ALB bypass blocked, /health, /api/status, WAF 403, ASG, SSM, RDS Multi-AZ, Alarms)
./scripts/verify.sh

# 4. Run live HTTP concurrency test against CloudFront (supports --url and --requests)
./scripts/simulate-load.sh --requests 200

# 5. Destroy all billable resources when done (prompts 'DESTROY'; supports --env and --yes)
./scripts/destroy.sh --region us-east-1 --env prod
```

> **Tip:** To customize the default Terraform resource prefix (`cloudpulse`), copy [`infra/terraform/terraform.tfvars.example`](infra/terraform/terraform.tfvars.example) to `terraform.tfvars` and override `project_name`, `db_name`, and `db_username` before initializing/applying in your AWS account.

---

## Cost Awareness & Limitations

- **Estimated Continuous Cost (`us-east-1`, on-demand):** ~**$145/month** if left running 24/7 (2x NAT Gateways ~\$65, Multi-AZ `db.t3.micro` ~\$28, ALB ~\$22, 2x `t3.micro` EC2 ~\$15, WAFv2 ~\$9, CloudFront/CloudWatch/S3/KMS ~\$6). Verify current rates with the [AWS Pricing Calculator](https://calculator.aws/).
- **Known Limitations:**
  - `deletion_protection = false` and `skip_final_snapshot = true` are set on RDS/ALB for clean lab teardown (`destroy.sh`); enable both before real production use.
  - Because `infra/terraform/*`, `scripts/*`, and `docs/*` are preserved unchanged from `AWS-SAA`, default identifiers still use `cloudpulse` unless overridden via `terraform.tfvars` / `var.project_name`.
  - CloudFront `forwarded_values` blocks are used for broad Terraform provider compatibility; future updates may migrate to managed `cache_policy_id` / `origin_request_policy_id`.
  - Live AWS deployment has **not** been executed in this environment; all live tests must be run in the owner's AWS account.

---

## License & Attribution

- Project code and IaC templates are licensed under the [MIT License](LICENSE).
- Architecture diagrams use the official **AWS Architecture Icons** package for documentation purposes. All AWS service names and icons are trademarks of Amazon Web Services, Inc.
