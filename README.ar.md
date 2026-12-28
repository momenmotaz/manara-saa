# مطعم منارة بيسترو — Manara Bistro (manara-saa) على AWS (Multi-AZ)

**تطبيق ويب لمطعم ساحلي متوسطي على معمارية AWS عالية التوافر (EC2 + ALB + ASG + RDS Multi-AZ)**

> [English Documentation (README.md)](README.md)

## نظرة عامة

**Manara Bistro** (`manara-saa`) هو تطبيق ويب متكامل لمطعم ساحلي متوسطي مبني باستخدام **Express** و **PostgreSQL**، يعمل على معمارية **AWS** عالية الاعتمادية (High Availability) وقابلة للتوسع (Scalability) عبر منطقتي توافر (**Availability Zones: `us-east-1a` و `us-east-1b`**):

- جميع خوادم التطبيق (**Amazon EC2** داخل **Auto Scaling Group**) وقاعدة البيانات (**Amazon RDS PostgreSQL Multi-AZ**) معزولة تماماً داخل **Private Subnets**.
- **المسار الموحّد للترافيك:** **Route 53 (Alias اختياري)** ← **CloudFront** (كاش `/static/*` وحقن هيدر سري `X-CloudFront-Verify`) ← **AWS WAFv2** (`REGIONAL` مع قواعد OWASP و Rate Limiting بالاعتماد على `X-Forwarded-For`) ← **Application Load Balancer (ALB)** مقفول على IP ranges الخاصة بـ CloudFront فقط ← **EC2** ← **RDS Multi-AZ**.
- **نشر التطبيق الحقيقي من S3:** يقوم Terraform بتجزئة ورفع **5 ملفات تشغيل فقط** من [`app/`](app/) (`package.json`, `package-lock.json`, `server.js`, `public/index.html`, `public/styles.css`) إلى Bucket S3 خاص مشفر بـ **KMS** ومُفعّل عليه Versioning، وتقوم خوادم EC2 بسحب الإصدار عبر **S3 Gateway VPC Endpoint** وتثبيت الحزم بـ `npm ci --omit=dev` وتشغيل `server.js` عبر `systemd`.
- **تشفير وموثوقية:** تشفير Storage و Secrets و S3 عبر **KMS CMK**، والتحقق من اتصال PostgreSQL عبر شهادة AWS RDS CA الرسمية، وتأمين إنشاء الجداول المتزامن باستخدام `pg_advisory_lock(84729103)`.
- الدخول الإداري للخوادم يتم بدون Bastion Host وبدون فتح بورت SSH عبر **AWS Systems Manager (Session Manager)**، والمراقبة والتنبيهات عبر **Amazon CloudWatch** و **Amazon SNS**.

> **ملاحظة حول البنية التحتية الموروثة:** مشروع `manara-saa` هو نسخة مستقلة من مشروع `AWS-SAA`، حيث تم استبدال التطبيق داخل [`app/`](app/) بتطبيق **Manara Bistro** (`manara-bistro-web`) مع الإبقاء على ملفات Terraform ([`infra/terraform/`](infra/terraform/)) وسكريبتات النشر ([`scripts/`](scripts/)) ومخططات المعمارية ([`docs/`](docs/)) **دون تغيير**. لذلك لا تزال المعرّفات الافتراضية في Terraform تستخدم البادئة `cloudpulse` (مثل `project_name = "cloudpulse"` و `alias/cloudpulse-prod` و `/etc/cloudpulse.env`) ما لم يتم تعديلها عبر `terraform.tfvars` / `var.project_name`.

---

## مخطط المعمارية (Architecture Diagram)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture-dark.png">
  <img src="docs/architecture.png" alt="مخطط معمارية AWS Multi-AZ لتطبيق Manara Bistro (manara-saa)" width="100%">
</picture>

- **ملف قابل للتعديل بالماوس (draw.io):** [`docs/architecture.drawio`](docs/architecture.drawio)
- **نسخة HTML تفاعلية (تعمل Offline):** [`docs/architecture.html`](docs/architecture.html)
- **صور عالية الدقة (PNG):** [`docs/architecture.png`](docs/architecture.png) (فاتح) · [`docs/architecture-dark.png`](docs/architecture-dark.png) (داكن)

---

## مميزات Manara Bistro والواجهات البرمجية وقاعدة البيانات

### أبرز المميزات
- **تصفح قائمة الطعام ديناميكياً:** فلترة الأطباق حسب الفئة (`Starters`، `Mains`، `Desserts`، `Drinks`).
- **حجز طاولات تفاعلي:** نموذج حجز مع تحقق من المدخلات وتخزين في **RDS PostgreSQL Multi-AZ**، مع **وضع احتياطي بالذاكرة (In-Memory Fallback)** تلقائي للتطوير المحلي بدون قاعدة بيانات.
- **سجل الحجوزات المؤكدة المباشر:** يعرض أحدث **20** حجزاً مؤكداً مع إظهار **EC2 Instance ID** و **Availability Zone** التي عالجت كل حجز.
- **شريط حالة التشغيل الحي (Multi-AZ Status Strip):** يعرض `EC2 Instance ID`، و `Availability Zone`، و `Database Tier`، و `Total Visits`، وإجمالي أصناف القائمة والحجوزات.
- **حزمة S3 محفوظة كما هي:** اسم الحزمة `manara-bistro-web` وتحتوي على نفس الـ **5 ملفات تشغيل** فقط المطلوبة في Terraform + ملف الاختبار `app/test/server.test.js` (دون إضافات تكسر الحزمة).

### نقاط النهاية (API Endpoints)

| الطريقة | المسار | الوظيفة |
|---|---|---|
| `GET` | `/` | واجهة موقع المطعم (`public/index.html`) |
| `GET` | `/static/styles.css` | ملف التنسيقات (`public/styles.css`) مع كاش على CloudFront |
| `GET` | `/health` | فحص صحة ALB Target Group (`SELECT 1` مع رد HTTP `503` آمن ومنقّى عند الخطأ) |
| `GET` | `/api/status` | بيانات IMDSv2 + عداد الزيارات `page_visits` + عدد أصناف القائمة والحجوزات |
| `GET` | `/api/menu` | جلب قائمة الطعام مع فلترة اختيارية عبر `?category=` (`Starters`, `Mains`, `Desserts`, `Drinks`) |
| `GET` | `/api/reservations` | جلب أحدث **20** حجزاً مؤكداً |
| `POST` | `/api/reservations` | إنشاء حجز جديد بعد التحقق (`guestName`، `partySize` من 1 إلى 12، `reservationDate` بصيغة `YYYY-MM-DD`، `timeSlot`، و `specialRequest` اختياري) |

### جداول PostgreSQL (مؤمّنة بـ `pg_advisory_lock(84729103)`)

| الجدول | الوظيفة |
|---|---|
| `menu_items` | أطباق المطعم المصنفة إلى `Starters` و `Mains` و `Desserts` و `Drinks` |
| `reservations` | الحجوزات المؤكدة مع بيانات الخادم ومنطقة التوافر التي عالجتها |
| `page_visits` | عداد الزيارات التراكمي المعروض عبر `/api/status` |

---

## المكونات المطبّقة مقابل الاختيارية

| المكون | الحالة | ملاحظات |
|---|---|---|
| **Multi-AZ VPC (`10.0.0.0/16`) و 6 Subnets و IGW و 2x NAT GW و S3 Endpoint و DB NACL** | **مطبّق** | البنية الشبكية الأساسية تُنشأ تلقائياً عبر Terraform |
| **KMS CMK و S3 Artifact Bucket (خاص + Versioning)** | **مطبّق** | تشفير RDS و Secrets Manager و EBS وحزمة `manara-bistro-web` |
| **ALB و Regional WAFv2 وحماية الـ Origin (`X-CloudFront-Verify` + Prefix List)** | **مطبّق** | منع الوصول المباشر للـ ALB على مستوى Security Group و Listener |
| **EC2 Launch Template (`IMDSv2`) و ASG وتطبيق Express/PostgreSQL (`systemd`)** | **مطبّق** | سحب الحزمة المكونة من 5 ملفات وتثبيت `npm ci --omit=dev` وفحص `/health` |
| **RDS PostgreSQL 16 Multi-AZ و Secrets Manager** | **مطبّق** | Primary + Standby متزامن + قفل `pg_advisory_lock(84729103)` + TLS |
| **SSM Session Manager و CloudWatch Dashboard و 3 Alarms و SNS Topic** | **مطبّق** | وصول إداري بدون SSH وتنبيهات وتوسع تلقائي |
| **CloudFront Default HTTPS (`*.cloudfront.net`)** | **مطبّق** | يعمل مباشرة بدون دومين مخصص |
| **Route 53 Alias و Health Check وشهادات ACM مخصصة** | **اختياري** | يتفعّل عند تمرير `domain_name` و `hosted_zone_id` و `cloudfront_acm_certificate_arn` (في `us-east-1`)، و `alb_acm_certificate_arn` لتشفير الاتصال حتى ALB |
| **اشتراك بريد SNS** | **اختياري** | يُنشأ عند تمرير `alert_email` (يتطلب تأكيد من البريد) |

---

## تقسيم الشبكة (VPC & CIDR Plan)

| الطبقة | `us-east-1a` | `us-east-1b` | الوظيفة والتوجيه |
|---|---|---|---|
| **VPC** | `10.0.0.0/16` | `10.0.0.0/16` | الشبكة الافتراضية الأساسية (DNS مفعّل) |
| **Public Subnets** | `10.0.1.0/24` | `10.0.2.0/24` | ALB و NAT Gateways (`0.0.0.0/0 -> IGW`) |
| **Private App Subnets** | `10.0.11.0/24` | `10.0.12.0/24` | خوادم EC2 (`0.0.0.0/0 -> Same-AZ NAT GW` + S3 VPC Endpoint) |
| **Private DB Subnets** | `10.0.21.0/24` | `10.0.22.0/24` | معزولة تماماً لـ RDS Primary و Standby بدون إنترنت + DB NACL |

---

## ربط الموارد بملفات Terraform

| الموارد / المسؤولية | ملف Terraform |
|---|---|
| الـ Provider والوسوم وبيانات AZs و AMI | [`infra/terraform/main.tf`](infra/terraform/main.tf) |
| المتغيرات وقواعد التحقق من الـ ARN والـ CIDR (الافتراضي `cloudpulse`) | [`infra/terraform/variables.tf`](infra/terraform/variables.tf) |
| VPC والـ 6 Subnets و IGW و 2x NAT GW و Route Tables و DB NACL | [`infra/terraform/vpc.tf`](infra/terraform/vpc.tf) |
| مفتاح KMS CMK (`alias/cloudpulse-prod`) و DB Subnet Group و RDS PostgreSQL 16 Multi-AZ | [`infra/terraform/rds.tf`](infra/terraform/rds.tf) |
| S3 Artifact Bucket (5 ملفات + Versioning + KMS + TLS Policy) و S3 Gateway Endpoint | [`infra/terraform/s3_artifacts.tf`](infra/terraform/s3_artifacts.tf) |
| Security Groups (ALB / App / DB) وقائمة CloudFront وصلاحيات IAM الأقل امتيازاً | [`infra/terraform/security.tf`](infra/terraform/security.tf) |
| ALB و Target Group (`/health`) و Listeners و `X-CloudFront-Verify` و Regional WAFv2 | [`infra/terraform/alb_waf.tf`](infra/terraform/alb_waf.tf) |
| Launch Template (`IMDSv2`) و ASG (`min=2`, `desired=2`, `max=6`) و Target Tracking & Step Scaling | [`infra/terraform/compute_asg.tf`](infra/terraform/compute_asg.tf) |
| سكريبت الإقلاع (`aws s3 sync` + `npm ci --omit=dev` + Secrets Manager -> `/etc/cloudpulse.env` + `systemd`) | [`infra/terraform/user_data.sh`](infra/terraform/user_data.sh) |
| CloudFront Distribution و Route 53 Alias و Health Check الاختياريين | [`infra/terraform/edge_dns.tf`](infra/terraform/edge_dns.tf) |
| لوحة مراقبة CloudWatch و 3 تنبيهات و SNS Topic | [`infra/terraform/observability.tf`](infra/terraform/observability.tf) |
| مخرجات النشر (`outputs.tf`) | [`infra/terraform/outputs.tf`](infra/terraform/outputs.tf) |

---

## الاختبار المحلي ووضع المحاكاة (بدون حساب AWS)

```bash
# 1. تثبيت حزم التشغيل وتشغيل اختبارات التطبيق محلياً (دون الحاجة لحساب AWS)
cd app && npm ci --omit=dev && npm test && cd ..

# 2. التحقق من سكريبتات Bash وتنسيق وصحة ملفات Terraform
bash -n scripts/*.sh infra/terraform/user_data.sh
terraform -chdir=infra/terraform fmt -check -recursive
terraform -chdir=infra/terraform init -backend=false
terraform -chdir=infra/terraform validate

# 3. وضع المحاكاة (Mock) للتجربة المحلية بدون إنشاء أي موارد على AWS
./scripts/deploy.sh --simulate --region us-east-1
./scripts/verify.sh --simulate
./scripts/simulate-load.sh --simulate
./scripts/destroy.sh --simulate
```

---

## النشر الفعلي على AWS والتحقق والحذف

**المتطلبات:** AWS CLI v2 مُعدّ مسبقاً، Terraform `>= 1.6.0`، و `jq`، و `python3` (للتحقق من بصمة حزمة S3 في `deploy.sh`).

> **تحذير التكلفة:** تشغيل البنية الفعلية يكلف حوالي **145 دولاراً شهرياً** (تقدير `us-east-1` على نظام on-demand) إذا تُركت تعمل 24/7 بسبب 2x NAT Gateways (حوالي 65 دولاراً) و Multi-AZ RDS `db.t3.micro` (حوالي 28 دولاراً) و ALB (حوالي 22 دولاراً) و 2x EC2 `t3.micro` (حوالي 15 دولاراً) و WAFv2 (حوالي 9 دولارات) و CloudFront/CloudWatch/S3/KMS (حوالي 6 دولارات). احرص دائماً على تشغيل `destroy.sh` بعد انتهاء التجربة.

```bash
# 1. فحص خطة التنفيذ (Plan) قبل إنشاء أي موارد
./scripts/deploy.sh --region us-east-1 --plan-only

# 2. النشر التفاعلي (يطلب تأكيد كتابي 'yes' بعد عرض الخطة)
./scripts/deploy.sh --region us-east-1 --env prod --email ops-alerts@example.com

# مثال نشر بدومين مخصص و HTTPS كامل (شهادة CloudFront يجب أن تكون في us-east-1)
./scripts/deploy.sh \
  --region us-east-1 \
  --domain manara.example.com \
  --zone-id Z0123456789EXAMPLE \
  --alb-cert-arn arn:aws:acm:us-east-1:123456789012:certificate/xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx \
  --cf-cert-arn arn:aws:acm:us-east-1:123456789012:certificate/yyyyyyyy-yyyy-yyyy-yyyy-yyyyyyyyyyyy

# 3. التحقق الفعلي عبر AWS CLI و CloudFront
./scripts/verify.sh

# 4. اختبار ضغط HTTP مباشر عبر CloudFront (يدعم --url و --requests)
./scripts/simulate-load.sh --requests 200

# 5. حذف جميع الموارد وإيقاف الفوترة (يطلب كتابة 'DESTROY'؛ يدعم --env و --yes)
./scripts/destroy.sh --region us-east-1 --env prod
```

### قيود وملاحظات مهمة
- تم ضبط `deletion_protection = false` و `skip_final_snapshot = true` لتسهيل حذف البيئة بعد التجربة عبر `destroy.sh`؛ يجب تفعيلهما قبل الاستخدام الإنتاجي الفعلي.
- لم يتم تنفيذ النشر الفعلي على AWS في هذه البيئة، ويجب تشغيل الاختبارات الحية داخل حساب AWS الخاص بك.
- لتغيير البادئة الافتراضية `cloudpulse`، انسخ [`infra/terraform/terraform.tfvars.example`](infra/terraform/terraform.tfvars.example) إلى `terraform.tfvars` وعدّل `project_name` و `db_name` و `db_username`.

---

## الترخيص والإسناد

- كود المشروع وقوالب IaC مرخصة بموجب [رخصة MIT](LICENSE).
- تستخدم مخططات المعمارية حزمة **AWS Architecture Icons** الرسمية لأغراض التوثيق؛ جميع أسماء وشعارات خدمات AWS علامات تجارية لشركة Amazon Web Services, Inc.
