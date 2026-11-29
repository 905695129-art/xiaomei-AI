# 中国大陆部署路线评估（决策前版本）

目标：Heart Studio 的用户主要在中国大陆。必须支持普通公寓家庭宽带和移动网络，关闭 VPN、代理、加速器、特殊 DNS 后直接使用。当前没有真实大陆运营商测量结果，因此本文件只用于筛选路线，不构成可用性承诺。

## 结论先行

暂不创建 Supabase 项目，也不锁定新加坡。优先把“境内云部署”作为生产候选，把 Supabase Singapore 保留为可对照的测试候选。最终决定必须由大陆真实网络测量、成本核算、备案/业务合规核验共同决定。

## 路线 A：Supabase Singapore（候选，不是已批准方案）

**优势**
- 现有 Edge Functions、SQL migrations 和客户端 adapter 已按 Supabase 组织，开发接入成本最低。
- Supabase 当前公开可选亚洲区域包括 Singapore、Tokyo、Seoul 等；公开区域列表没有中国大陆节点。
- Supabase 项目主区域创建后不能直接更换，换区需要迁移到新项目。

**主要风险**
**新增的供应商网络风险证据（必须纳入评估）**
- Supabase 官方在 2026-03-26 的工程文章公开记录：多个国家/地区曾发生 ISP 或监管层针对 `*.supabase.co` 的 DNS 或传输层封锁；其案例包括阿联酋、也门、印度。文章并未声称中国大陆当前封锁 Supabase，但足以证明“境外平台域名在某些地区/运营商可能不可达”是现实风险，不能用普通海外可访问性推断大陆可访问性。
- Supabase 官方故障排查文档也明确提到，某些网络的 DNS resolver 可能无法解析 `supabase.co`。
- 因此，若项目 URL 使用 `*.supabase.co`，即使 Singapore 数据库本身运行正常，只要大陆用户所在网络无法解析或建立连接，产品仍不可用；改用自定义域名也不能自动解决底层 IP/路由/平台访问限制。

- 页面静态资源、分享 API、数据库和对象存储的访问链路都要单独测。Edge Functions 在离用户最近的边缘执行，并不意味着数据库和 Storage 源站也在大陆。
- 中国大陆到境外源站的网络路径会受运营商、地区、跨境链路和缓存命中率影响；缓存未命中仍需回源。
- 不能用加拿大、美国或 CI 的测试结果代替大陆测试；不能把“新加坡地理上近”当成“大陆无 VPN 可用”的证据。

**采用门槛**
- 至少电信/联通/移动家庭宽带及 4G/5G，跨多个地区，无 VPN/代理完成端到端测试。
- 首页、Edge Functions、Postgres Data API、媒体 Storage、分享与回应链路全部通过。
- 测量 DNS/TLS 成功率、p50/p95 延迟、超时率和跨境回源情况。
- 先核算项目套餐、流量、存储、日志等费用，并确认数据处理/隐私要求。
- 任何主流运营商出现稳定 VPN 依赖或无法访问，即不作为正式生产方案。

## 路线 B：中国大陆云厂商（优先生产候选）

可选组件组合（仅列架构，不创建资源）：
- API：云函数/函数计算，提供与现有 API adapter 相同的 HTTPS 契约。
- 数据库：境内托管 PostgreSQL。
- 媒体：境内对象存储，私有桶 + 短时签名上传/下载。
- 静态资源与媒体：大陆 CDN。
- 安全：服务端密钥管理、接口限流、WAF/风控、日志脱敏、备份与告警。

例如阿里云官方文档提供 Function Compute 与 RDS PostgreSQL 的同地域/VPC 访问方案；对象存储 OSS 可配 CDN。华为云也提供 OBS + CDN 的中国大陆服务范围。它们是技术上可评估的组件，不代表已选定供应商或已确认价格。

**优势**
- API、数据库、对象存储和 CDN 节点可以部署在中国大陆，网络路径更贴近主要用户。
- 函数与数据库同地域、同 VPC 可使用内网访问，减少数据库暴露在公网的风险。
- 不需要让大陆用户依赖境外 Supabase Project URL 才能创建和读取作品。

**前置条件与风险**
- 使用中国大陆节点提供互联网信息服务，通常需要先完成 ICP 备案；经营性业务可能还涉及其他许可/资质，需根据实际业务、主体和收费模式核实。
- CDN 服务范围包含中国大陆时，加速域名也需满足备案要求；不能只给境外源站加一个大陆 CDN 就默认免备案。
- 域名、备案主体、服务器接入商、网站/App 业务内容必须匹配。
- 需要把现有 Supabase Edge Functions 逻辑移植为目标云厂商的 API 服务，并重做签名上传、权限校验、日志和部署流水线；这不是简单改一个 URL。

## CDN 与边缘网络特别提醒

不要默认把 Cloudflare 普通全球 CDN 当作中国大陆加速方案。Cloudflare 官方说明其全球网络不含中国大陆数据中心，普通全球网络用户通常由境外节点服务，跨境流量可能增加延迟和丢包；Cloudflare China Network 属于单独方案，并要求有效 ICP 备案/许可。境内 CDN 应优先评估有大陆节点、备案接入能力和三网覆盖的国内云厂商，并以真实运营商测试验收。

## 关键链路拆分

| 层 | Supabase Singapore 候选 | 中国大陆云候选 | 验收重点 |
|---|---|---|---|
| 网页首屏 | GitHub Pages/静态站或自定义 CDN | 境内 CDN/静态托管 | DNS、TLS、首屏加载 |
| 分享 API | Supabase Edge Functions | 境内云函数/API 服务 | 无 VPN 下请求成功率 |
| 数据库 | Singapore Postgres/Data API | 境内 RDS PostgreSQL | API 读写、超时、数据位置 |
| 媒体 | Supabase Storage | 境内 OSS/OBS + CDN | 上传、播放、缓存命中 |
| 运维 | Supabase Dashboard | 国内云监控/日志 | 告警、备份、恢复、成本 |

## 现有代码迁移策略

保持前端 API adapter 的业务契约稳定：`createShare`、`getShare`、`submitResponse`、`getResponses`、`revokeShare`。把供应商差异封装在服务端，不让前端或 APK 持有数据库管理员密钥。若最终选境内云，重写服务端适配器即可，不把 Supabase 专属 SDK 混入 UI。

## 决策流程

1. 先确认域名/备案主体/业务类型可行性（不在未核实前购买长期资源）。
2. 准备一个最小探测 API 与静态测试页，针对候选节点做大陆无 VPN 实测。
3. 对两条路线用同一套测试矩阵比较：电信、联通、移动；家庭 Wi-Fi 与 4G/5G；不同地区；多轮端到端。
4. 同时比较首年固定成本、流量/存储成本、迁移成本、后续运维复杂度。
5. 通过验收并经用户明确批准后，才创建正式生产资源。

## 官方资料

- Supabase 区域列表与换区限制：<https://supabase.com/docs/guides/platform/regions>
- Supabase Edge Function 区域执行说明：<https://supabase.com/docs/guides/functions/regional-invocation>
- 阿里云 Function Compute 访问 RDS PostgreSQL：<https://help.aliyun.com/zh/functioncompute/access-the-rds-postgresql-database>
- 阿里云 OSS CDN 加速：<https://help.aliyun.com/zh/oss/user-guide/cdn-acceleration>
- 华为云 OBS CDN 服务范围与备案说明：<https://support.huaweicloud.com/usermanual-obs/obs_03_0600.html>
- 华为云大陆节点 ICP 备案说明：<https://support.huaweicloud.com/icprb-icp/zh-cn_topic_0115815923.html>
