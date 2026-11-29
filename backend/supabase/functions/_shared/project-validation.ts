export type ValidationResult = { ok: true } | { ok: false; code: string };

const ITEM_TYPES = new Set(["文字", "照片", "语音", "视频", "互动问题", "小惊喜"]);
const MODES = new Set(["letter", "surprise", "play"]);
const THEMES = new Set(["rose", "dream", "gold", "night"]);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const boundedString = (value: unknown, max: number) =>
  typeof value === "string" && value.length <= max;
const validId = (value: unknown) =>
  (typeof value === "string" && value.length > 0 && value.length <= 80) ||
  (typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
const validImageData = (value: unknown) => {
  if (value == null || value === "") return true;
  if (typeof value !== "string" || value.length > 600_000) return false;
  return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(value);
};

/**
 * Validate the actual V148 complete-backup shape before it is persisted.
 * Local IndexedDB blob keys and embedded mediaData are deliberately rejected:
 * neither is a remotely retrievable media asset, so accepting them would create
 * a share that silently loses its photos/audio/video on another device.
 */
export function validateHeartStudioProject(project: unknown): ValidationResult {
  if (!isRecord(project) || project.product !== "Heart Studio") return { ok: false, code: "invalid_heart_studio_backup" };
  if (!Array.isArray(project.levels) || !Array.isArray(project.items)) return { ok: false, code: "invalid_heart_studio_backup" };
  if (project.levels.length < 1 || project.levels.length > 100 || project.items.length > 500) return { ok: false, code: "project_item_limit_exceeded" };

  if (project.mode != null && (typeof project.mode !== "string" || !MODES.has(project.mode))) return { ok: false, code: "invalid_project_mode" };
  if (project.theme != null && (typeof project.theme !== "string" || !THEMES.has(project.theme))) return { ok: false, code: "invalid_project_theme" };
  for (const key of ["work", "author", "recipient", "intro", "notice", "version", "createdAt"] as const) {
    if (project[key] != null && !boundedString(project[key], key === "intro" || key === "notice" ? 4000 : 300)) return { ok: false, code: "invalid_project_field" };
  }
  if (!validImageData(project.coverData) || !validImageData(project.payData)) return { ok: false, code: "invalid_project_image" };

  const levelIds = new Set<string>();
  for (const raw of project.levels) {
    if (!isRecord(raw) || !validId(raw.id) || !boundedString(raw.name, 100) || typeof raw.name !== "string" || !raw.name.trim()) return { ok: false, code: "invalid_project_level" };
    const id = String(raw.id);
    if (levelIds.has(id)) return { ok: false, code: "duplicate_project_level_id" };
    levelIds.add(id);
    if (typeof raw.price !== "number" || !Number.isFinite(raw.price) || raw.price < 0 || raw.price > 1_000_000) return { ok: false, code: "invalid_project_price" };
    if (raw.hint != null && !boundedString(raw.hint, 500)) return { ok: false, code: "invalid_project_level_hint" };
  }

  for (const raw of project.items) {
    if (!isRecord(raw) || typeof raw.type !== "string" || !ITEM_TYPES.has(raw.type)) return { ok: false, code: "invalid_project_item" };
    if (raw.mediaData != null || raw.blobKey != null) return { ok: false, code: "media_upload_not_supported_yet" };
    if (raw.text != null && !boundedString(raw.text, 8000)) return { ok: false, code: "invalid_project_item_text" };
    if (raw.name != null && !boundedString(raw.name, 180)) return { ok: false, code: "invalid_project_item_name" };
    if (!validId(raw.levelId) || !levelIds.has(String(raw.levelId))) return { ok: false, code: "invalid_project_item_level" };
  }
  return { ok: true };
}
