const DATA_URL_PREFIX_REGEX = /^data:(image\/[a-zA-Z0-9.+-]+);base64,/;
const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);
const MAX_PROFILE_IMAGE_BYTES = 600 * 1024; // 600 KB decoded (~800 KB base64)

/**
 * Extracts a Buffer and MIME type from a base64 or data-URI image payload.
 * When `options.validate` is true, restricts MIME types to JPEG/PNG/WebP and
 * enforces a non-empty buffer within `MAX_PROFILE_IMAGE_BYTES`.
 */
function parseProfileImageInput(profileImage, options = {}) {
  if (!profileImage || typeof profileImage !== "string") {
    return null;
  }

  const { validate = false, fieldLabel = "Image" } = options;
  const trimmed = profileImage.trim();
  const match = trimmed.match(DATA_URL_PREFIX_REGEX);
  const contentType = (match?.[1] || "image/png").toLowerCase();
  const base64Data = match ? trimmed.slice(match[0].length) : trimmed;

  if (validate && !ALLOWED_IMAGE_MIME_TYPES.has(contentType)) {
    const error = new Error(
      `${fieldLabel} must be a JPEG, PNG, or WebP image.`,
    );
    error.statusCode = 400;
    throw error;
  }

  if (validate && (!base64Data || !/^[A-Za-z0-9+/=]+$/.test(base64Data.replace(/\s+/g, "")))) {
    const error = new Error(`${fieldLabel} must be a valid base64 image.`);
    error.statusCode = 400;
    throw error;
  }

  const data = Buffer.from(base64Data, "base64");

  if (validate && data.length === 0) {
    const error = new Error(`${fieldLabel} cannot be empty.`);
    error.statusCode = 400;
    throw error;
  }

  if (validate && data.length > MAX_PROFILE_IMAGE_BYTES) {
    const error = new Error(
      `${fieldLabel} exceeds the 600 KB limit. Please choose a smaller image.`,
    );
    error.statusCode = 400;
    throw error;
  }

  return {
    data,
    contentType,
  };
}

/**
 * Converts a stored Mongoose image subdocument into a base64 data URL.
 */
function serializeProfileImage(profileImage) {
  const imageData = profileImage?.data;
  if (!imageData) {
    return null;
  }

  let base64Image = null;
  if (Buffer.isBuffer(imageData)) {
    base64Image = imageData.toString("base64");
  } else if (imageData?.type === "Buffer" && Array.isArray(imageData.data)) {
    base64Image = Buffer.from(imageData.data).toString("base64");
  } else if (imageData?.buffer && Buffer.isBuffer(imageData.buffer)) {
    base64Image = imageData.buffer.toString("base64");
  }

  if (!base64Image) {
    return null;
  }

  const contentType = profileImage?.contentType || "image/png";
  return `data:${contentType};base64,${base64Image}`;
}

module.exports = {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_PROFILE_IMAGE_BYTES,
  parseProfileImageInput,
  serializeProfileImage,
};
