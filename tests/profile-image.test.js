const test = require("node:test");
const assert = require("node:assert/strict");
const {
  MAX_PROFILE_IMAGE_BYTES,
  parseProfileImageInput,
  serializeProfileImage,
} = require("../utils/profileImage");
const { patchUserProfileSchema } = require("../validators/users");
const { User } = require("../models/user");
const {
  getUserHandler,
  patchUserProfileHandler,
} = require("../controller/users");
const { postVerifyAuthTokenHandler } = require("../controller/authentications");

function createMockRes() {
  return {
    statusCode: 200,
    body: undefined,
    ended: false,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    end() {
      this.ended = true;
      return this;
    },
  };
}

test("parseProfileImageInput preserves jpeg content type from data URL", () => {
  const payload = "data:image/jpeg;base64," + Buffer.from("hello").toString("base64");
  const parsed = parseProfileImageInput(payload);
  assert.equal(parsed.contentType, "image/jpeg");
  assert.equal(parsed.data.toString("utf8"), "hello");
});

test("parseProfileImageInput falls back to image/png for raw base64", () => {
  const parsed = parseProfileImageInput(Buffer.from("pngdata").toString("base64"));
  assert.equal(parsed.contentType, "image/png");
  assert.equal(parsed.data.toString("utf8"), "pngdata");
});

test("serializeProfileImage handles Buffer, serialized Buffer, and missing data", () => {
  const buf = Buffer.from("abc");
  assert.equal(
    serializeProfileImage({ data: buf, contentType: "image/jpeg" }),
    `data:image/jpeg;base64,${buf.toString("base64")}`,
  );
  assert.equal(
    serializeProfileImage({
      data: { type: "Buffer", data: [97, 98, 99] },
      contentType: "image/png",
    }),
    `data:image/png;base64,${buf.toString("base64")}`,
  );
  assert.equal(serializeProfileImage({}), null);
  assert.equal(serializeProfileImage(undefined), null);
});

test("patchUserProfileSchema accepts base64 string, empty string, and null for image and header", () => {
  assert.equal(patchUserProfileSchema.validate({ profileImage: "data:image/jpeg;base64,abc" }).error, undefined);
  assert.equal(patchUserProfileSchema.validate({ profileImage: null }).error, undefined);
  assert.equal(patchUserProfileSchema.validate({ profileImage: "" }).error, undefined);
  assert.ok(patchUserProfileSchema.validate({ profileImage: 123 }).error);

  assert.equal(patchUserProfileSchema.validate({ profileHeader: "data:image/jpeg;base64,abc" }).error, undefined);
  assert.equal(patchUserProfileSchema.validate({ profileHeader: null }).error, undefined);
  assert.equal(patchUserProfileSchema.validate({ profileHeader: "" }).error, undefined);
  assert.ok(patchUserProfileSchema.validate({ profileHeader: 123 }).error);
});

test("patchUserProfileHandler stores uploaded image and clears on null/empty string", async (t) => {
  let savedCount = 0;
  const fakeUser = {
    _id: "user-1",
    name: "Sam",
    email: "sam@example.com",
    username: "sam",
    profileImage: undefined,
    async save() {
      savedCount += 1;
    },
  };

  t.mock.method(User, "findOne", async () => fakeUser);

  // Upload JPEG data URL
  const jpegDataUrl = `data:image/jpeg;base64,${Buffer.from("imgbytes").toString("base64")}`;
  const res1 = createMockRes();
  await patchUserProfileHandler(
    { user: { email: "sam@example.com" }, body: { profileImage: jpegDataUrl } },
    res1,
  );
  assert.equal(savedCount, 1);
  assert.equal(fakeUser.profileImage.contentType, "image/jpeg");
  assert.equal(fakeUser.profileImage.data.toString("utf8"), "imgbytes");
  assert.deepEqual(res1.body, { status: "OK" });

  // Remove via null
  const res2 = createMockRes();
  await patchUserProfileHandler(
    { user: { email: "sam@example.com" }, body: { profileImage: null } },
    res2,
  );
  assert.equal(savedCount, 2);
  assert.equal(fakeUser.profileImage, undefined);

  // Re-upload then remove via empty string
  fakeUser.profileImage = parseProfileImageInput(jpegDataUrl);
  const res3 = createMockRes();
  await patchUserProfileHandler(
    { user: { email: "sam@example.com" }, body: { profileImage: "" } },
    res3,
  );
  assert.equal(savedCount, 3);
  assert.equal(fakeUser.profileImage, undefined);
});

test("getUserHandler omits profileHeader while postVerifyAuthTokenHandler serializes both", async (t) => {
  const buf = Buffer.from("avatar");
  const headerBuf = Buffer.from("banner");
  const fakeUsers = [
    {
      toObject: () => ({
        _id: "u1",
        name: "Alice",
        email: "alice@example.com",
        isAdmin: true,
        profileImage: { data: buf, contentType: "image/jpeg" },
        profileHeader: { data: headerBuf, contentType: "image/webp" },
      }),
    },
    {
      toObject: () => ({
        _id: "u2",
        name: "Bob",
        email: "bob@example.com",
        isAdmin: false,
      }),
    },
  ];

  t.mock.method(User, "find", async () => fakeUsers);

  const usersRes = createMockRes();
  await getUserHandler({}, usersRes);
  assert.equal(
    usersRes.body[0].profileImage,
    `data:image/jpeg;base64,${buf.toString("base64")}`,
  );
  assert.equal("profileHeader" in usersRes.body[0], false);
  assert.equal(usersRes.body[1].profileImage, null);

  const verifyRes = createMockRes();
  await postVerifyAuthTokenHandler(
    {
      user: {
        _id: "u1",
        name: "Alice",
        email: "alice@example.com",
        isAdmin: true,
        username: "alice",
        profileImage: { data: buf, contentType: "image/jpeg" },
        profileHeader: { data: headerBuf, contentType: "image/webp" },
      },
    },
    verifyRes,
  );
  assert.equal(
    verifyRes.body.user.profileImage,
    `data:image/jpeg;base64,${buf.toString("base64")}`,
  );
  assert.equal(
    verifyRes.body.user.profileHeader,
    `data:image/webp;base64,${headerBuf.toString("base64")}`,
  );
});

test("patchUserProfileHandler stores, clears, and validates profileHeader", async (t) => {
  let savedCount = 0;
  const fakeUser = {
    _id: "user-2",
    name: "Pat",
    email: "pat@example.com",
    username: "pat",
    profileHeader: undefined,
    async save() {
      savedCount += 1;
    },
  };

  t.mock.method(User, "findOne", async () => fakeUser);

  const bannerDataUrl = `data:image/webp;base64,${Buffer.from("bannerbytes").toString("base64")}`;
  const res1 = createMockRes();
  await patchUserProfileHandler(
    { user: { email: "pat@example.com" }, body: { profileHeader: bannerDataUrl } },
    res1,
  );
  assert.equal(res1.statusCode, 200);
  assert.equal(savedCount, 1);
  assert.equal(fakeUser.profileHeader.contentType, "image/webp");
  assert.equal(fakeUser.profileHeader.data.toString("utf8"), "bannerbytes");

  // Clear with null
  const res2 = createMockRes();
  await patchUserProfileHandler(
    { user: { email: "pat@example.com" }, body: { profileHeader: null } },
    res2,
  );
  assert.equal(savedCount, 2);
  assert.equal(fakeUser.profileHeader, undefined);

  // Reject unsupported MIME type (e.g. SVG)
  const svgRes = createMockRes();
  await patchUserProfileHandler(
    {
      user: { email: "pat@example.com" },
      body: {
        profileHeader: `data:image/svg+xml;base64,${Buffer.from("<svg/>").toString("base64")}`,
      },
    },
    svgRes,
  );
  assert.equal(svgRes.statusCode, 400);
  assert.match(svgRes.body.message, /JPEG, PNG, or WebP/);
  assert.equal(savedCount, 2);

  // Reject oversized image (> 600 KB decoded)
  const oversizedRes = createMockRes();
  const oversizedDataUrl = `data:image/jpeg;base64,${Buffer.alloc(MAX_PROFILE_IMAGE_BYTES + 1, 1).toString("base64")}`;
  await patchUserProfileHandler(
    { user: { email: "pat@example.com" }, body: { profileHeader: oversizedDataUrl } },
    oversizedRes,
  );
  assert.equal(oversizedRes.statusCode, 400);
  assert.match(oversizedRes.body.message, /600 KB/);
  assert.equal(savedCount, 2);

  // Clear with empty string
  fakeUser.profileHeader = parseProfileImageInput(bannerDataUrl);
  const res3 = createMockRes();
  await patchUserProfileHandler(
    { user: { email: "pat@example.com" }, body: { profileHeader: "" } },
    res3,
  );
  assert.equal(savedCount, 3);
  assert.equal(fakeUser.profileHeader, undefined);
});
