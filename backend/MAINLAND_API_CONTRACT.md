# Heart Studio 境内云 API 契约（供应商中立）

目标：保持前端只依赖稳定的业务 API；阿里云/华为云只作为服务端部署实现，不把厂商 SDK 或长期密钥放进 APK/浏览器。所有 API 通过 HTTPS；API、PostgreSQL、对象存储优先同一大陆地域，数据库仅走 VPC 内网。

## 1. 分享生命周期

状态机：
- `draft`：已创建草稿，只有创建者密钥可管理；接收者不可读取。
- `uploading`：正在上传媒体，接收者不可读取。
- `active`：所有引用媒体已 finalize，分享链接可访问。
- `revoked`：创建者撤销，立即禁止读取/提交回应/签发媒体下载票据。
- `expired`：超过过期时间，效果同 revoked；对象进入异步清理队列。

发布只能按顺序：draft → uploading → active。禁止直接从客户端把状态设为 active。每个 finalize 操作必须幂等。

## 2. API 路由

统一前缀 `/api/v1`，JSON UTF-8；所有写请求支持 `Idempotency-Key`，服务器对同一创建者/操作/幂等键返回同一结果。

| 方法与路径 | 权限 | 作用 |
|---|---|---|
| POST `/shares/drafts` | 匿名创建，IP 限流 | 创建 draft，返回 shareId、一次性 creatorSecret |
| POST `/shares/{shareId}/media/tickets` | creatorSecret | 校验配额并创建 pending media，返回短时 PUT ticket |
| POST `/shares/{shareId}/media/{mediaId}/finalize` | creatorSecret | 服务端回读对象、验签名/大小/媒体容器和真实轨道，标记 ready |
| POST `/shares/{shareId}/publish` | creatorSecret | 校验作品结构、所有媒体 ready、配额，原子切换 active 并返回 shareToken |
| POST `/shares/read` | shareToken 放 JSON body | 读取 active 且未过期分享，返回作品和 mediaId，不返回永久对象 URL |
| POST `/shares/{shareId}/media/{mediaId}/download-ticket` | 有效 shareToken | 验证媒体属于该分享且 ready，返回短时 GET URL |
| POST `/shares/respond` | shareToken | 提交接收者回应 |
| POST `/shares/{shareId}/responses` | creatorSecret | 读取回应 |
| POST `/shares/{shareId}/revoke` | creatorSecret | 原子撤销并排队清理媒体对象 |

错误响应不回显 token、creatorSecret、对象 key、签名 URL 或供应商内部错误。无效/过期/撤销分享对外统一 404，避免探测 token 状态。

## 3. 数据模型建议（PostgreSQL）

### shares
- `id uuid primary key`
- `share_token_hash bytea unique not null`；只存 token 的 SHA-256 hash
- `creator_secret_hash bytea not null`；只存 secret 的 SHA-256 hash
- `status text check (draft/uploading/active/revoked/expired)`
- `project_data jsonb`；只存不含二进制媒体的结构化内容
- `expires_at/revoked_at/created_at/updated_at`
- `view_count bigint check >= 0`

### share_media
- `id uuid primary key`，服务端生成
- `share_id uuid references shares(id)`
- `object_key text unique not null`，服务端生成，客户端不可指定
- `kind/mime/size_bytes/sha256`
- `status pending/ready/deleted`
- `upload_expires_at/created_at/ready_at/deleted_at`
- 对 `share_id` 建索引；对 pending 过期时间建清理索引

### share_responses
- `id uuid primary key`
- `share_id uuid references shares(id) on delete cascade`
- `response_data jsonb`
- `created_at`

业务表不开放匿名直接 CRUD。API 服务端在每次请求中验证 share token / creator secret，并在事务中校验 share 状态、媒体归属与状态。对象存储不承担业务授权判断。

## 4. 上传与下载规则

- ticket 只授权一个服务端生成的 object key、一个 HTTP method、固定内容类型和大小范围；有效期建议 5 分钟。
- 浏览器直传绕过 API 中转，降低函数超时和双倍带宽；但服务端必须 finalize 回读对象并做真实校验。
- 对 MP4/WebM/Ogg，容器魔数不等于真实轨道类型；必须用可信解析器确认 audio/video track 与 kind 一致，拒绝无轨道、损坏、超长时长或超高分辨率媒体。
- 所有 bucket 私有，关闭公开列举；下载 URL 短时签发，不写入应用日志。
- 对象 key 不含姓名、手机号、用户输入文件名或其他个人信息。
- 撤销先更新数据库状态，再异步删除对象；签发下载票据时必须重新检查 share 状态。
- pending 上传 30 分钟未 finalize 自动清理；已删除记录和对象使用幂等任务重试。

## 5. 限流和资源保护建议

- 创建 draft：每 IP 5 次/10 分钟。
- 分享读取：每 IP 90 次/分钟、每 token 30 次/分钟。
- 提交回应：每 IP 10 次/分钟、每分享 20 次/分钟。
- 创建者管理：每 IP 与 creatorSecret 各 20 次/分钟。
- 上传票据：每分享每分钟 20 次；媒体数最多 100、单作品总量 200 MiB。
- 所有接口增加网关/WAF 限流、请求体大小限制、并发限制和异常告警；数据库计数限流不能代替 DDoS 防护。

## 6. 中国大陆上线门槛

- 服务器、数据库、对象存储和 CDN 均选定大陆地域，并确认域名备案主体、接入商和业务许可要求。
- CORS 只允许正式网页域名，不使用通配符 Origin。
- 分别用电信/联通/移动家庭宽带、4G/5G，无 VPN/代理/加速器/特殊 DNS 测 DNS、TLS、API、上传、下载、播放和回应。
- 多省份重复测试；记录成功率、p50/p95、失败类型和 CDN 回源率。
- 完成备份恢复、数据删除、隐私政策、用户举报、密钥轮换、成本告警后才能生产发布。

## 当前状态
本文件是目标 API/数据库契约，不代表已部署。现有 Supabase Edge Functions 是验证阶段实现；没有境内云账号授权、域名备案资料、真实网络测量或资源预算，因此尚未创建云资源。前端 V148 仍使用本机 IndexedDB，跨设备分享尚未打通。
