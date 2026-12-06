const DATA_URL_PREFIX_REGEX = /^data:(image\/[a-zA-Z0-9.+-]+);base64,/;

/**
 * Extracts a Buffer and MIME type from a base64 or data-URI image payload.
 */
function parseProfileImageInput(profileImage) {
  if (!profileImage || typeof profileImage !== "string") {
    return null;
  }

  const match = profileImage.match(DATA_URL_PREFIX_REGEX);
  const contentType = match?.[1] || "image/png";
  const base64Data = match ? profileImage.slice(match[0].length) : profileImage;

  return {
    data: Buffer.from(base64Data, "base64"),
    contentType,
  };
}

/**
 * Converts a stored Mongoose profileImage subdocument into a base64 data URL.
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
  parseProfileImageInput,
  serializeProfileImage,
};
