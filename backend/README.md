# Heart Studio V149 云端分享后端（待部署）

本目录是在 V148 本地预览基础上新增的后端实现起点。它不改变当前在线预览，也不宣称云端功能已经上线。

## 已准备的内容
- Supabase 数据库迁移：匿名作品、分享 token 哈希、创建者密钥哈希、过期/撤销状态、访问计数、接收者回应。
- Edge Functions：创建分享、读取分享、提交回应、创建者读取回应/撤销分享。
- 前端 API adapter：`client/heart-studio-cloud.js`。
- 直接匿名数据库访问已由 RLS 禁止；写入和读取经过 Edge Functions 校验。

## 部署前必须具备
1. 创建一个 Supabase 项目并取得 Project URL 与服务端 Secret API key（新格式优先）；旧项目仍可使用 legacy service-role key。
2. 在受控终端登录 Supabase CLI 并链接项目。
3. 在 Supabase Dashboard 的 Integrations → Data API 中确认 Data API 已启用且 `public` schema 在 Exposed schemas 中。2026-10-30 起，新建表默认不再自动暴露；本项目迁移已对 `service_role` 显式授权、对 `anon`/`authenticated` 撤权并启用 RLS，但仍必须确认项目 Data API/schema 设置正确。随后执行全部数据库迁移（包括 `202611290004_heart_studio_rate_limits.sql`、`202611290005_heart_studio_media.sql`、`202611290006_heart_studio_media_cleanup.sql`），并验证限流与媒体清理 RPC 可用。
4. 将 `HEART_STUDIO_ALLOWED_ORIGINS` 与 `SUPABASE_URL` 配置好。Edge Functions 优先读取平台注入的 `SUPABASE_SECRET_KEYS` JSON 对象中的 `default` key；旧环境会回退读取 `SUPABASE_SERVICE_ROLE_KEY`。不要把服务端 Secret API key 放进自定义 `SUPABASE_*` secret（该前缀由平台保留），也不要把任何服务端密钥交给浏览器。`HEART_STUDIO_ALLOWED_ORIGINS` 必须是正式网页源站的精确 Origin 逗号分隔列表（例如 `https://your-domain.cn,https://www.your-domain.cn`），不要填写路径、尾部斜杠或 `*`。未配置时浏览器跨域访问默认不获授权。
5. 在可信终端设置 `SUPABASE_URL` 和 `SUPABASE_SECRET_KEYS`（或兼容的 `SUPABASE_SERVICE_ROLE_KEY`），运行 `deno run --allow-env=SUPABASE_URL,SUPABASE_SECRET_KEYS,SUPABASE_SERVICE_ROLE_KEY --allow-net backend/tools/data-api-preflight.ts`。脚本以 `limit=0` 检查四张核心表能否经 PostgREST 访问；任何权限/暴露问题都会失败退出，不输出密钥或服务端错误正文。该检查只验证 Data API 可达，不代替 Edge Function、RPC、RLS 和端到端验收。\n6. 部署四个 Edge Functions。
7. 在正式域名上配置允许的 CORS 来源、隐私政策、删除/撤销流程和监控。
8. 将 adapter 接入创建者保存/分享页，并把接收端从本地预演渲染改为读取 token 对应作品。

## 部署命令（由项目持有人在自己的 Supabase 环境执行）
```sh
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase db push
supabase secrets set HEART_STUDIO_ALLOWED_ORIGINS=https://your-domain.cn,https://www.your-domain.cn
# SUPABASE_URL 和 SUPABASE_SECRET_KEYS 由 Supabase 平台注入；旧项目可继续使用平台注入的 SUPABASE_SERVICE_ROLE_KEY
supabase functions deploy create-share
supabase functions deploy get-share
supabase functions deploy submit-response
supabase functions deploy manage-share
```

不要把 service-role key 放进网页、APK、GitHub 仓库或客户端配置。

## API 契约
- `POST /functions/v1/create-share`：`{ project, expiresAt? }`，返回一次性显示的 `shareToken` 与 `creatorSecret`。
- `POST /functions/v1/get-share`：`{ shareToken }`，返回作品 JSON；token 放在 JSON body，不放 URL；失效、撤销或过期均返回 404。
- `POST /functions/v1/submit-response`：`{ shareToken, response }`，接收者提交回应。
- `POST /functions/v1/manage-share`：`{ action: "responses" | "revoke", shareToken, creatorSecret }`。

## 媒体存储抽象已准备
- `media/PROVIDER_ACCEPTANCE.md` 定义境内对象存储适配验收门槛，特别记录 OSS 预签名 PUT 无法强制 `content-length-range` 的限制；不能把上传后校验误当作上传前限额。
- `media/contract.ts` 提供供应商中立的存储接口、媒体大小/MIME 限制与魔数识别；测试纳入 backend CI。
- 已从 V148 APK HTML 核对本地媒体链路：IndexedDB `heartStudioV1Media/blobs` 保存 Blob，内容记录 `blobKey/name/mime/size`，备份导出才转换为 `mediaData`。因此跨设备发布必须把本地 blob 映射为云端 mediaId，不能传递本机 blobKey。

## 当前明确未完成
- 没有 Supabase 项目凭证，尚未部署到真实云端。
- V148 HTML 尚未接入此 adapter，原来的邀请文案仍不是可跨设备访问的分享链接。
- 已按 V148 完整备份字段建立项目 schema 校验：章节 ID 唯一、价格/文本/主题/模式/内容类型/章节引用逐项校验；封面和收款码只接受受限 PNG/JPEG/WebP data URL。
- 新增媒体元数据迁移 `202611290005_heart_studio_media.sql`：私有媒体记录、MIME/单文件大小约束、服务端生成 object key、项目行锁保护的原子 100 个文件/200 MiB 配额预留，以及 pending → ready 条件更新 RPC。迁移尚未应用到真实数据库。\n- `media/service.ts` 已实现供应商中立的上传票据、finalize、下载票据编排；`service_test.ts` 覆盖鉴权、配额、签名故障回滚、digest/魔数/轨道检查、过期票据和状态竞争。CI 已纳入该测试。
- `media/oss-verified-private-operations.ts` 新增私有对象操作验证层：读取对象前检查 HEAD 大小、限制流式读取上限、计算实际 SHA-256、调用可信媒体解析器、限制 GET 签名 URL 为 HTTPS 且最长 60 秒，并校验对象 key。CI 覆盖摘要、截断/超限对象、下载签名和删除路径。该模块依赖注入的 OSS SDK bridge 与可信音视频解析器；尚未绑定真实 `ali-oss` 实例，也未部署 Bucket，因此不代表真实对象存储已经接通。
- `media/ali-oss-v6-bridge.ts` 新增 ali-oss v6 对象客户端桥接：将 `head` 元数据、`getStream` 异步迭代流、`signatureUrl` 和 `delete` 映射到验证层所需接口，并提供取消时销毁底层流的处理。CI 使用 mock SDK 验证流分块、元数据、签名、删除和错误路径。该桥接可接收已配置的 ali-oss 客户端，但当前仓库尚未包含实际 `ali-oss` 运行时依赖、凭证加载/轮换、Edge Function接线和媒体解析器；不能据此认定生产OSS已连通。
- `media/ali-oss-runtime.ts` 新增 Node 兼容可信服务运行时的 `ali-oss@6.23.0` 客户端工厂，启用 HTTPS 与 Signature V4，校验 region/bucket/endpoint/凭证配置，并支持可选 STS token；必须注入真实可信媒体解析器，不提供假解析回退。该模块尚未接入生产 API 运行时或 Supabase Edge Functions；仓库目前也没有OSS密钥、Bucket和实际服务部署。\n- 图片/音频/视频尚未迁移到实际私有对象存储。当前 API 会拒绝 `mediaData` 和本机 IndexedDB `blobKey`，避免生成跨设备无法读取的假分享；媒体分享必须先实现签名上传/下载与配额。
- 已加入数据库原子限流：创建分享每 IP 5 次/10 分钟；读取分享每 IP 90 次/分钟、每 token 30 次/分钟；提交回应每 IP 10 次/分钟、每分享 20 次/分钟；管理回应/撤销每 IP 与每创建者密钥各 20 次/分钟。所有端点另有 IP 全局 120 次/分钟保护。限流键使用服务端密钥 HMAC-SHA-256，不保存原始 IP/token/secret；数据库 RPC 不可用时写接口/读取接口 fail-closed 返回 503。
- 限流迁移尚未应用到真实数据库；过期桶需在生产环境配置定期清理任务（建议 pg_cron 每 30 分钟执行一次 `DELETE FROM public.heart_studio_rate_limits WHERE expires_at < now()`）。限流 IP 只读取 Supabase 边缘网关注入的 `x-forwarded-for` 首地址，不回退到客户端可自行伪造的 `x-real-ip` 等头。WAF/网关级限流仍需在最终境内云平台配置，数据库限流不是 DDoS 防护替代品。
- 垃圾内容举报/删除后台、正式隐私政策、监控和备份策略仍未完成。
- 不含支付订单、真实到账校验或自动退款。
- creatorSecret 只在创建分享时返回一次；前端接入后必须提示用户安全保存，不能明文上传日志。

## 上线门槛
先完成项目凭证配置与部署，再接入前端；完成跨设备真机验收、媒体上传、回应回传、撤销/过期、滥用防护后，才可对外称“跨设备分享已上线”。


## 中国大陆无 VPN 网络探测

使用 `tools/mainland-network-probe.html` 在中国大陆真实设备浏览器中运行。测试前关闭 VPN、代理、网络加速器和特殊 DNS；分别使用电信/联通/移动家庭宽带及 4G/5G 测试。报告只保存在本地，导出 JSON 后可汇总比较。探测器不写入项目数据，也不需要 service_role key。不要把 service_role key 输入页面。


## 媒体清理队列（代码已实现，尚未部署）
- `202611290006_heart_studio_media_cleanup.sql` 增加过期 pending 上传回收、删除任务领取、完成确认和指数退避重试 RPC。
- `media/cleanup-worker.ts` 与 `media/supabase-cleanup-repository.ts` 提供批次清理执行器和 Supabase RPC 适配器。
- 分享撤销改为单个事务 RPC：先撤销分享，再将全部关联媒体标记 deleted 并入队，避免“分享已撤销但媒体永远未进入清理队列”。
- 生产必须配置定时触发器或受控 Worker，每次调用 `runOnce(50)`；数据库领取租约为 5 分钟，失败后采用 1 分钟起、最高 1 小时的退避重试。
- 当前 Worker 仅有可测试的执行器，不是已运行的常驻服务或已配置的定时任务。上线时还需加服务端入口、运行凭证、监控和失败告警。


## 浏览器跨域安全（代码已实现，部署时必须配置）
- Edge Functions 不再返回通配符 `Access-Control-Allow-Origin: *`。
- 所有 JSON 成功/错误响应、限流响应与 OPTIONS 预检都使用 `HEART_STUDIO_ALLOWED_ORIGINS` 精确匹配。
- 不在白名单的 Origin 不会获得 CORS 授权；OPTIONS 预检返回 403。
- 未配置白名单时默认不授权任何浏览器 Origin。原生客户端不依赖浏览器 CORS，但仍必须走服务端鉴权。
- CI 覆盖允许来源、拒绝来源、无 Origin 请求及预检拒绝测试。
