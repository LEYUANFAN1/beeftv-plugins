// HaryAI's models (https://haryai.com/models.json) as a BeefTV model channel.
// Every model uses a request format BeefTV already ships: chat-completion for
// chat, openai-image for images (BeefTV sends Seedream in Ark's JSON format
// itself), volcengine-ark-video for Seedance.

import { SNAPSHOT } from "./models.snapshot.js";

export const CHANNEL_ID = "haryai";
export const CHANNEL_NAME = "HaryAI";
export const BASE_URL = "https://api.haryai.com";
export const MODELS_URL = "https://haryai.com/models.json";
const RETIRED_MODEL_IDS = [
  "dreamina-seedance-2-5-260628-unlock",
  "dreamina-seedance-2-5-flash-261115-unlock",
];

/** The public list, or the one shipped with this version when it can't be read. */
export async function loadModels() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(MODELS_URL, { signal: controller.signal });
    if (res.ok) {
      const { models } = await res.json();
      const supported = Array.isArray(models) && models.filter((m) =>
        typeof m?.id === "string" && typeof m.name === "string"
        && ["chat", "image", "video"].includes(m.kind) && !RETIRED_MODEL_IDS.includes(m.id));
      if (supported?.length) return supported;
    }
  } catch {
    // The bundled model details also work when the public catalog is offline.
  } finally {
    clearTimeout(timer);
  }
  return SNAPSHOT;
}

// Seedance's reference limits per request (Volcengine Ark, "创建视频生成任务"):
// 2.5 takes 30 images, 10 videos and 10 audio clips; Flash 10 / 5 / 5. Clips
// run 2 to 30 s each, videos 30 s together.
function seedanceReferences(m) {
  const flash = m.id.includes("flash");
  const max = m.references;
  return {
    promptMaxChars: 4000,
    minImages: 0,
    maxImages: max?.image ?? (flash ? 10 : 30),
    maxImageBytes: 30 * 1024 * 1024,
    maxVideos: max?.video ?? (flash ? 5 : 10),
    maxVideoBytes: 200 * 1024 * 1024,
    minVideoDurationSeconds: 2,
    maxVideoDurationSeconds: 30,
    maxVideoTotalDurationSeconds: 30,
    minVideoHeight: 480,
    maxAudios: max?.audio ?? (flash ? 5 : 10),
    maxAudioBytes: 15 * 1024 * 1024,
    minAudioDurationSeconds: 2,
    maxAudioDurationSeconds: 30,
    maxAudioTotalDurationSeconds: 30,
    maxTotalReferences: 0,
  };
}

export function profileOf(m) {
  if (m.kind === "chat") {
    return {
      model: m.id,
      displayName: m.name,
      capability: "text",
      protocol: "chat-completion",
      authType: "bearer",
      capabilityConfig: {
        version: 1,
        text: {
          references: m.readsImages
            ? { promptMaxChars: 200000, maxImages: 10, maxImageBytes: 10 * 1024 * 1024 }
            : { promptMaxChars: 200000, maxImages: 0, maxImageBytes: 0 },
          streaming: true,
          thinking: true,
        },
      },
    };
  }
  if (m.kind === "image") {
    const profile = { model: m.id, displayName: m.name, capability: "image", protocol: "openai-image", authType: "bearer" };
    // Seedream: no capability config, BeefTV knows its sizes and sends it in
    // Ark's format, where response_format can't be set.
    if (/seedream/i.test(m.id)) return profile;
    // The others (Nano Banana): BeefTV's own openai-image defaults, which it
    // only takes whole, with one change: response_format url. The gateway
    // keeps the image for a day and answers a link, which BeefTV downloads and
    // resumes on its own; inline base64 is a multi-MB answer that is lost when
    // a slow line stalls.
    return { ...profile, capabilityConfig: { version: 1, image: urlImage() } };
  }
  if (m.kind === "video") {
    const resolutions = m.resolutions?.length ? m.resolutions : ["480p", "720p"];
    return {
      model: m.id,
      displayName: m.name,
      capability: "video",
      protocol: "volcengine-ark-video",
      authType: "bearer",
      capabilityConfig: {
        version: 1,
        video: {
          references: seedanceReferences(m),
          duration: { selection: "range", min: m.seconds?.min ?? 4, max: m.seconds?.max ?? 15, step: 1, default: 5 },
          ratios: ["16:9", "9:16", "4:3", "3:4", "1:1", "21:9", "adaptive"],
          defaultRatio: "16:9",
          resolutions,
          defaultResolution: resolutions.includes("720p") ? "720p" : resolutions[0],
          generateAudio: { supported: true, default: true },
          watermark: { supported: true, default: false },
          // Draft mode: a 480p draft, then its 1080p final (Seedance 2.5 only).
          draft: { supported: m.draft === true, default: false },
          operations: ["text_to_video", "image_to_video", "reference_to_video", ...(m.draft === true ? ["draft_to_final"] : [])],
          defaultOperation: "text_to_video",
          operationReferences: {
            text_to_video: { maxImages: 0, maxVideos: 0, maxAudios: 0 },
            image_to_video: { minImages: 1, maxImages: 2, maxVideos: 0, maxAudios: 0 },
          },
        },
      },
    };
  }
  return null;
}

/** The channel to write. Models the user added to it by hand are kept. */
export function buildChannel({ apiKey, models, allowedIds, existing }) {
  const allowed = new Set(allowedIds);
  const profiles = models.filter((model) => allowed.has(model.id)).map(profileOf).filter(Boolean);
  if (apiKey && profiles.length === 0) return null;
  const managed = new Set([...RETIRED_MODEL_IDS, ...SNAPSHOT.map((m) => m.id), ...models.map((m) => m.id)]);
  const extraModels = (existing?.models || []).filter((id) => typeof id === "string" && !managed.has(id));
  const extraProfiles = (existing?.modelProfiles || []).filter((p) => p && extraModels.includes(p.model));
  return {
    id: CHANNEL_ID,
    name: CHANNEL_NAME,
    scope: "user",
    baseUrl: BASE_URL,
    ...(apiKey ? { apiKey } : {}),
    apiFormat: "openai",
    models: [...profiles.map((p) => p.model), ...extraModels],
    modelProfiles: [...profiles, ...extraProfiles],
  };
}

// BeefTV's default image capability for openai-image (backend/internal/
// modelcatalog/capability_image.go, DefaultImageCapabilityConfig and
// defaultImageSizeValues, read 2026-11-30), with response_format url.
function urlImage() {
  return {
    references: { promptMaxChars: 32000, maxImages: 16, maxImageBytes: 30 * 1024 * 1024, maskSupported: false },
    size: {
      parameter: "size",
      values: [
        "auto", "1:1", "3:2", "2:3", "4:3", "3:4", "16:9", "21:9", "9:16",
        "1024x1024", "1360x1024", "1024x1360", "1536x1024", "1024x1536", "1024x1280", "1280x1024", "2048x880", "1824x1024", "1024x1824",
        "2048x2048", "2304x1728", "1728x2304", "2496x1664", "1664x2496", "1792x2240", "2240x1792", "3024x1296", "2560x1440", "1440x2560",
        "2880x2880", "3264x2448", "2448x3264", "3504x2336", "2336x3504", "2560x3200", "3200x2560", "3808x1632", "3840x2160", "2160x3840",
      ],
      default: "1:1",
      allowCustom: true,
    },
    quality: { supported: true, values: ["auto", "low", "medium", "high"], default: "auto" },
    transparentBackground: { supported: true, default: false },
    sequentialGeneration: { supported: false, default: false },
    responseFormat: { supported: true, value: "url" },
    outputFormat: { supported: true },
    maxOutputs: 1,
  };
}
