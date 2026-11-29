/// <reference lib="deno.ns" />

import { validateHeartStudioProject } from "./project-validation.ts";

const validProject = (): any => ({
  product: "Heart Studio",
  version: "V2 complete local backup",
  createdAt: "2026-11-29T09:00:00.000Z",
  theme: "rose",
  mode: "letter",
  work: "一份心意",
  author: "创建者",
  recipient: "接收者",
  intro: "给你准备了一点惊喜",
  coverData: "",
  payData: "",
  levels: [{ id: 1, name: "心里话", price: 0, hint: "慢慢打开" }],
  items: [{ type: "文字", text: "你好", name: "", levelId: 1 }],
});

Deno.test("accepts a valid V148 project backup", () => {
  if (!validateHeartStudioProject(validProject()).ok) throw new Error("valid backup rejected");
});

Deno.test("rejects an item linked to a missing level", () => {
  const project = validProject();
  project.items[0].levelId = 999;
  const result = validateHeartStudioProject(project);
  if (result.ok || result.code !== "invalid_project_item_level") throw new Error("missing level reference accepted");
});

Deno.test("rejects duplicate level IDs", () => {
  const project = validProject();
  project.levels.push({ id: 1, name: "重复", price: 1, hint: "" });
  const result = validateHeartStudioProject(project);
  if (result.ok || result.code !== "duplicate_project_level_id") throw new Error("duplicate level ID accepted");
});

Deno.test("rejects local-only media references instead of creating broken cross-device shares", () => {
  const project = validProject();
  project.items[0] = { type: "照片", text: "照片说明", name: "photo.jpg", levelId: 1, blobKey: "indexeddb-only-key" };
  const result = validateHeartStudioProject(project);
  if (result.ok || result.code !== "media_upload_not_supported_yet") throw new Error("local-only media pointer accepted");
});

Deno.test("rejects unknown content types and invalid image data URLs", () => {
  const badType = validProject();
  badType.items[0].type = "未知类型";
  if (validateHeartStudioProject(badType).ok) throw new Error("unknown content type accepted");
  const badImage = validProject();
  badImage.coverData = "data:image/svg+xml,<svg/>";
  if (validateHeartStudioProject(badImage).ok) throw new Error("SVG data URL accepted");
});
