# Heart Studio 媒体存储实施契约（供应商中立）

## 当前 V148 媒体数据链路（已从 APK HTML 核对）
- 媒体文件保存在 IndexedDB：数据库 `heartStudioV1Media`，对象仓库 `blobs`。
- 每条内容保存 `blobKey`、`name`、`mime`、`size`；页面通过 `getMediaBlob(blobKey)` 读取 Blob 并创建临时 Object URL。
- 完整备份导出时读取 Blob 并转成 data URL 字段 `mediaData`；导入时再写回 IndexedDB。
- 因而分享 JSON 不能直接序列化本机 `blobKey`：接收者设备没有创建者设备的 IndexedDB。也不应把大体积 base64 塞进分享 JSON。

## 统一媒体契约
实现见 `backend/media/contract.ts`。前端 adapter 和境内云后端只依赖此契约，不依赖供应商 SDK。

### 上传流程（两阶段发布）
1. 创建分享草稿，服务端生成不可预测的 project/share ID，状态为 `draft`。
2. 客户端从本地 IndexedDB 读取 Blob，计算 SHA-256，申请上传票据。
3. 服务端校验登录/创建者 secret、项目归属、媒体数量/总配额、允许 MIME、单文件大小；返回短时、单对象、仅 PUT 的签名 URL。
4. 客户端直传私有对象存储；不把对象设置为 public。
5. 客户端调用 finalize；服务端从对象存储读取真实对象元数据和文件头，校验实际字节数、SHA-256、魔数 MIME 与声明一致，再将媒体记录标记为 ready。
6. 全部媒体 ready 后才 finalize share；只有 active share 能被接收者读取。
7. 接收者读取分享 JSON 时只得到 mediaId；经 shareId/有效期/撤销状态授权后，服务端返回短时下载 URL。
8. 分享撤销、过期或作品删除时，异步幂等清理对应对象；未完成上传的 draft 由 TTL 清理任务回收。

### 默认安全边界（上线前可调参）
- 单文件上限：图片 12 MiB、音频 20 MiB、视频 80 MiB。
- 单作品媒体总配额：200 MiB；同时限制媒体数量（建议 100 个）和分享总 JSON 体积。
- MIME 白名单：JPEG/PNG/WebP；MP3/MP4 audio/Ogg/WebM/WAV；MP4/WebM/QuickTime video。拒绝 SVG、HTML、脚本和未知类型。
- 服务器必须从对象存储回读真实字节并检查大小、SHA-256、文件容器签名；不能信任浏览器的 `File.type`、扩展名或客户端 checksum。`contract.ts` 只识别容器，不会把 MP4/WebM/Ogg 容器误当成确定的音视频轨道类型。生产 finalize 必须再用可信媒体解析器检查实际轨道与声明 MIME/kind 一致；容器签名本身不足以证明视频文件里真的有视频轨道。
- object key 使用服务端随机 ID（例如 `shares/{shareId}/{mediaId}`），禁止用户提供路径；bucket 私有，关闭公开列举。
- 上传/下载 URL 有效期建议 5 分钟；限制方法、对象 key、Content-Type 和最大长度；不要把签名 URL 写入日志。
- service-role/云访问密钥只在服务端密钥管理中；前端、APK、公开仓库都不得出现。
- 先创建 pending media record 再签发 URL；未 finalize 的记录和对象按 TTL 清理，避免孤儿对象。
- 删除必须幂等；删除分享时先将分享置为 revoked/expired，再异步删对象，防止删除过程中仍可签发下载 URL。


## 已实现的供应商中立业务服务层（2026-11-29）
- `media/service.ts` 将创建上传票据、finalize、下载票据三个动作与云厂商 SDK 解耦。
- 创建票据前先验证 creatorSecret；数据库 repository 的 `reservePending` 必须在事务中原子执行媒体数量/总字节配额检查并预留记录，避免并发绕过配额。
- PUT ticket 只返回 mediaId、短时 URL、固定 headers 和大小上限，不向浏览器返回内部 objectKey；上传票据有效期 5 分钟。
- finalize 必须由 provider 对私有对象流式计算 SHA-256/真实大小，并调用可信媒体解析器检查轨道；服务层再比对 MIME/容器/音视频轨道、时长和尺寸，最后以条件更新 pending → ready，避免重复 finalize 或撤销竞态。
- 下载票据要求分享当前可读、媒体属于该分享且状态 ready；下载 URL 有效期缩短为 60 秒，减少撤销后的残余访问窗口。
- `service_test.ts` 覆盖创建者鉴权、分享归属、原子配额拒绝、签名服务故障回滚 pending、digest/容器/轨道校验、过期上传票据、状态竞争和下载授权。
- 数据层迁移 `supabase/migrations/202611290005_heart_studio_media.sql` 已增加私有媒体元数据表、数据库侧 MIME/单文件大小约束、项目行锁下原子配额预留（100 个文件/200 MiB）、服务端生成 object key、pending → ready 条件更新和 pending 释放 RPC。该 SQL 尚未在真实 PostgreSQL 执行。\n- 这是经过接口和自动化测试的业务编排层；尚未实现阿里云 OSS / 华为云 OBS 的实际签名与对象检查 adapter，也没有 TypeScript 数据库 repository 实现或真实云端集成测试。过期 pending/撤销后的对象清理 worker 与定时调度仍待实现。

## 供应商落地映射
- 阿里云候选：OSS 私有 Bucket + 服务端 STS/签名 URL + 境内 API/函数计算 + 境内 PostgreSQL；数据库与 OSS 同地域，服务端密钥放 KMS/环境密钥管理。
- 华为云候选：OBS 私有桶 + 临时授权/签名 URL + FunctionGraph/API 网关 + 境内 PostgreSQL。
- 两者都必须核对目标地域、三网可达性、备案主体、跨域 CORS、回源/下载流量计费和生命周期规则；此文档不代表已选定供应商或已创建资源。

## 前端接入原则
- 保留 IndexedDB 作为离线草稿和本机预览缓存。
- 发布时上传媒体并将分享数据中的 `blobKey` 替换为 `mediaId`（建议增加 `mediaRef` 字段，保留原 blobKey 只用于本地）。
- 接收端若有 `mediaRef`，走云端短时下载 URL；若只有 `blobKey`，仅在同设备本地预览使用。
- 旧作品和导入/导出格式保持兼容；不得删除用户本地 Blob，除非用户明确删除本地媒体。
- 目前没有实际云服务 endpoint、域名、签名实现和大陆实测，因此不能接入或宣称云端媒体分享已可用。

## 测试
`contract_test.ts` 覆盖请求校验、大小/MIME 边界和常见媒体魔数。真实供应商 adapter 还必须增加签名 URL 权限、越权访问、过期、撤销、对象删除、配额竞争、断点失败/重试、内容与声明 MIME 不一致等集成测试。


## 供应商官方能力核对（2026-11-29）
- 阿里云 OSS 官方支持浏览器端直传：服务端签发 STS 临时凭证、PostObject Policy 或 PUT 预签名 URL；长期 AccessKey 留在服务端。浏览器跨域上传必须配置 Bucket CORS，且应限制到正式页面 Origin、PUT/POST 方法和必要响应头。
- 阿里云官方说明，POST Policy 可约束对象前缀、有效期、上传大小和内容条件；简单单文件可用 PUT 预签名 URL，断点/分片上传应优先评估 STS/SDK。
- 华为云 OBS 官方支持按 HTTP 方法生成短时临时授权 URL，可为 PUT 上传或 GET 下载签名；同样需要正确配置 CORS 并验证签名。
- 供应商选择不能只看签名功能。还需用大陆电信/联通/移动网络实测 Bucket endpoint、API endpoint、TLS、CORS 预检、上传/下载和 CDN 域名。
- 目前仅核对公开技术能力，没有创建 Bucket、云函数、数据库或 CDN，也没有报价确认或大陆网络实测。
