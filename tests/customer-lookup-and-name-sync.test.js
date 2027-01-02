const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const { validateObjectId } = require("../validators");
const { getCustomerDetailsHandler } = require("../controller/customers");
const { patchUserProfileHandler } = require("../controller/users");
const { Customer } = require("../models/customer");
const { User } = require("../models/user");

function createMockRes() {
  return {
    body: undefined,
    ended: false,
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

test("validateObjectId accepts 24-hex ObjectIds and rejects 12-byte usernames", () => {
  const validId = "66a6754a2c8d524ad94f4c73";
  assert.equal(validateObjectId(validId, false), true);
  assert.equal(validateObjectId(new mongoose.Types.ObjectId(validId), false), true);

  // "bhagwat_tech" is 12 bytes, which mongoose.Types.ObjectId.isValid() accepts on its own.
  assert.equal(mongoose.Types.ObjectId.isValid("bhagwat_tech"), true);
  assert.equal(validateObjectId("bhagwat_tech", false), false);
  assert.throws(() => validateObjectId("bhagwat_tech"));
});

test("getCustomerDetailsHandler resolves 12-character usernames and uses User.name as display name", async (t) => {
  const userId = new mongoose.Types.ObjectId("66a6754a2c8d524ad94f4c73");
  const findOneFilters = [];
  const customerFindQueries = [];
  let populateArgs;

  t.mock.method(User, "findOne", async (filter) => {
    findOneFilters.push(filter);
    if (filter.username === "bhagwat_tech") {
      return { _id: userId, username: "bhagwat_tech", name: "Bhagwat Mishra" };
    }
    return null;
  });

  t.mock.method(Customer, "find", (filter) => {
    customerFindQueries.push(filter);
    return {
      async populate(args) {
        populateArgs = args;
        return [
          {
            toObject: () => ({
              _id: "cust-1",
              name: "Saurav Sanjay",
              bio: "Bio",
              userId: {
                _id: userId,
                username: "bhagwat_tech",
                name: "Bhagwat Mishra",
                profileImage: undefined,
                profileHeader: {
                  data: Buffer.from("header"),
                  contentType: "image/jpeg",
                },
              },
              connections: [],
            }),
          },
        ];
      },
    };
  });

  const res = createMockRes();
  await getCustomerDetailsHandler({ params: { id: "Bhagwat_Tech" } }, res);

  assert.deepEqual(findOneFilters, [{ username: "bhagwat_tech" }]);
  assert.equal(String(customerFindQueries[0].userId), String(userId));
  assert.deepEqual(populateArgs, {
    path: "userId",
    select: "profileImage profileHeader username name",
  });
  assert.equal(res.ended, true);
  assert.equal(res.body.length, 1);
  assert.equal(res.body[0].name, "Bhagwat Mishra");
  assert.equal("name" in res.body[0].userId, false);
  assert.equal(res.body[0].userId.username, "bhagwat_tech");
  assert.equal(
    res.body[0].userId.profileHeader,
    `data:image/jpeg;base64,${Buffer.from("header").toString("base64")}`,
  );
});

test("getCustomerDetailsHandler falls back to username lookup when 24-hex ID matches no customer", async (t) => {
  const hexUsername = "abcdefabcdefabcdefabcdef";
  const realUserId = new mongoose.Types.ObjectId("66a6754a2c8d524ad94f4c73");
  const customerFindQueries = [];

  t.mock.method(User, "findOne", async (filter) => {
    if (filter.username === hexUsername) {
      return { _id: realUserId, username: hexUsername, name: "Hex User" };
    }
    return null;
  });

  t.mock.method(Customer, "find", (filter) => {
    customerFindQueries.push(filter);
    return {
      async populate() {
        if (String(filter.userId) === String(realUserId)) {
          return [
            {
              toObject: () => ({
                _id: "cust-hex",
                name: "Old Name",
                userId: {
                  _id: realUserId,
                  username: hexUsername,
                  name: "Hex User",
                },
                connections: [],
              }),
            },
          ];
        }
        return [];
      },
    };
  });

  const res = createMockRes();
  await getCustomerDetailsHandler({ params: { id: hexUsername } }, res);

  assert.equal(customerFindQueries.length, 2);
  assert.equal(String(customerFindQueries[0].userId), hexUsername);
  assert.equal(String(customerFindQueries[1].userId), String(realUserId));
  assert.equal(res.body[0].name, "Hex User");
});

test("getCustomerDetailsHandler throws noRecordsFound when a 24-hex ID matches no customer or username", async (t) => {
  const missingId = "66a6754a2c8d524ad94f4c99";

  t.mock.method(User, "findOne", async () => null);
  t.mock.method(Customer, "find", () => ({
    async populate() {
      return [];
    },
  }));

  await assert.rejects(
    () => getCustomerDetailsHandler({ params: { id: missingId } }, createMockRes()),
    { message: "No records found for this resource.:404" },
  );
});

test("patchUserProfileHandler syncs updated name to Customer record", async (t) => {
  const updateCalls = [];
  const fakeUser = {
    _id: "66a6754a2c8d524ad94f4c73",
    name: "Saurav Sanjay",
    email: "user@production.com",
    username: "bhagwat_tech",
    async save() {},
  };

  t.mock.method(User, "findOne", async () => fakeUser);
  t.mock.method(Customer, "updateOne", async (...args) => {
    updateCalls.push(args);
    return { acknowledged: true };
  });

  const res = createMockRes();
  await patchUserProfileHandler(
    {
      user: { email: "user@production.com" },
      body: { name: "Bhagwat Mishra" },
    },
    res,
  );

  assert.equal(fakeUser.name, "Bhagwat Mishra");
  assert.equal(updateCalls.length, 1);
  assert.deepEqual(updateCalls[0][0], { userId: fakeUser._id });
  assert.equal(updateCalls[0][1].$set.name, "Bhagwat Mishra");
  assert.ok(updateCalls[0][1].$set.updatedAt instanceof Date);
  assert.deepEqual(res.body, { status: "OK" });
});

test("legacy Customer hydration does not fabricate createdAt/updatedAt and falls back to userId timestamp", async (t) => {
  const userId = new mongoose.Types.ObjectId("679c9f686c20cfe813435e8b");
  const customerId = new mongoose.Types.ObjectId("679c9f686c20cfe813435e8d");

  const hydrated = Customer.hydrate({
    _id: customerId,
    userId,
    name: "Legacy User",
    connections: [],
  });
  assert.equal(hydrated.createdAt, undefined);
  assert.equal(hydrated.updatedAt, undefined);

  t.mock.method(Customer, "find", () => ({
    async populate() {
      return [
        {
          toObject: () => ({
            _id: customerId,
            name: "Legacy User",
            userId: { _id: userId, username: "legacy", name: "Legacy User" },
            connections: [],
          }),
        },
      ];
    },
  }));

  const res = createMockRes();
  await getCustomerDetailsHandler({ params: { id: String(userId) } }, res);

  assert.equal(res.body[0].createdAt.toISOString(), "2025-01-31T10:01:12.000Z");
  assert.equal(res.body[0].updatedAt, undefined);
});

test("getCustomerDetailsHandler preserves stored createdAt when present", async (t) => {
  const userId = new mongoose.Types.ObjectId("679c9f686c20cfe813435e8b");
  const storedCreatedAt = new Date("2025-02-10T08:00:00.000Z");

  t.mock.method(Customer, "find", () => ({
    async populate() {
      return [
        {
          toObject: () => ({
            _id: "cust-stored",
            name: "Stored User",
            createdAt: storedCreatedAt,
            userId: { _id: userId, username: "stored", name: "Stored User" },
            connections: [],
          }),
        },
      ];
    },
  }));

  const res = createMockRes();
  await getCustomerDetailsHandler({ params: { id: String(userId) } }, res);

  assert.equal(res.body[0].createdAt.toISOString(), storedCreatedAt.toISOString());
});
