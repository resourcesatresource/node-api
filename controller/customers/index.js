const { isEmpty } = require("lodash");

const { update, find, findOne } = require("../../helpers/tables");
const { Customer } = require("../../models/customer");
const { constructObjectId } = require("../../utils/db");
const {
  patchConnectionSchema,
  patchEditConnectionSchema,
  patchCustomerProfileSchema,
} = require("../../validators/customers");
const { validateInputFields, validateObjectId } = require("../../validators/");
const { throwError } = require("../../utils/errors");
const { ErrorKind } = require("../../constants/errors");
const {
  checkIfConnectionExists,
  resolveCustomerCreatedAt,
} = require("./helpers");
const { User } = require("../../models/user");
const { serializeProfileImage } = require("../../utils/profileImage");

const getCustomersHandler = async (_, res) => {
  const user = await find(Customer);

  if (isEmpty(user)) {
    throwError(ErrorKind.noRecordsFound);
  }

  return res.json(user).end();
};

const CUSTOMER_USER_SELECT = "profileImage profileHeader username name";

const getCustomerDetailsHandler = async (req, res) => {
  const { id } = req.params;

  const isObjectIdValid = validateObjectId(id, false);
  const normalizedUsername = id.trim().toLowerCase();

  let searchPayload = {};

  // If the id is a valid 24-hex ObjectId, search by userId first; otherwise look up by username.
  if (!isObjectIdValid) {
    const user = await findOne(User, { username: normalizedUsername });
    if (isEmpty(user)) {
      throwError(ErrorKind.noRecordsFound);
    }

    searchPayload.userId = user._id;
  } else {
    searchPayload.userId = constructObjectId(id);
  }

  let customers = await find(Customer, searchPayload).populate({
    path: "userId",
    select: CUSTOMER_USER_SELECT,
  });

  if (isEmpty(customers) && isObjectIdValid) {
    const userByUsername = await findOne(User, {
      username: normalizedUsername,
    });
    if (!isEmpty(userByUsername)) {
      customers = await find(Customer, {
        userId: userByUsername._id,
      }).populate({
        path: "userId",
        select: CUSTOMER_USER_SELECT,
      });
    }
  }

  if (isEmpty(customers)) {
    throwError(ErrorKind.noRecordsFound);
  }

  const response = customers.map((customer) => {
    const customerObj =
      typeof customer.toObject === "function"
        ? customer.toObject()
        : {
            ...customer,
            ...(customer.userId ? { userId: { ...customer.userId } } : {}),
          };

    const resolvedCreatedAt = resolveCustomerCreatedAt({
      ...customerObj,
      $isDefault:
        typeof customer.$isDefault === "function"
          ? customer.$isDefault.bind(customer)
          : undefined,
    });
    if (resolvedCreatedAt) {
      customerObj.createdAt = resolvedCreatedAt;
    }

    if (customerObj?.userId) {
      if (customerObj.userId.name) {
        customerObj.name = customerObj.userId.name;
      }
      delete customerObj.userId.name;
      customerObj.userId.profileImage = serializeProfileImage(
        customerObj.userId.profileImage,
      );
      customerObj.userId.profileHeader = serializeProfileImage(
        customerObj.userId.profileHeader,
      );
    }

    return customerObj;
  });

  return res.json(response).end();
};

const postCustomerHandler = async (req, res) => {
  const { _id: userId, name } = req.user;

  let customer;
  try {
    customer = await Customer.findOneAndUpdate(
      { userId },
      { $setOnInsert: { userId, name } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    customer = await Customer.findOne({ userId });
    if (!customer) throw error;
  }

  return res.send(customer).end();
};

const patchCustomerProfileHandler = async (req, res) => {
  validateInputFields(patchCustomerProfileSchema, req.body);

  const customer = await update(Customer, { userId: req.user._id }, {
    $set: { bio: req.body.bio, updatedAt: new Date() },
  });
  if (!customer) {
    throwError(ErrorKind.noRecordsFound);
  }
  return res.json({ bio: customer.bio }).end();
};

const patchConnectionHandler = async (req, res) => {
  validateInputFields(patchConnectionSchema, req.body, res);

  const { _id: userId } = req.user;

  const { name, description = "", url, iconName = "" } = req.body;

  const response = await update(
    Customer,
    { userId },
    {
      $addToSet: { connections: { name, description, url, iconName } },
    },
  );

  if (isEmpty(response)) {
    throwError(ErrorKind.unableToInsertData);
  }

  return res.json(response).end();
};

const deleteConnectionHandler = async (req, res) => {
  const id = req.params.id;
  const { _id: userId } = req.user;

  validateObjectId(id);

  const customerDetails = await findOne(Customer, {
    userId,
  });

  if (
    isEmpty(customerDetails) ||
    !checkIfConnectionExists(id, customerDetails)
  ) {
    throwError(ErrorKind.noRecordsFound);
  }

  const response = await update(
    Customer,
    {
      userId,
    },
    {
      $pull: {
        connections: { _id: constructObjectId(id) },
      },
    },
  );

  if (isEmpty(response)) {
    throwError(ErrorKind.unableToDeleteData);
  }

  return res.json(response).end();
};

const patchEditConnectionHandler = async (req, res) => {
  const id = req.params.id;

  validateObjectId(id);

  validateInputFields(patchEditConnectionSchema, req.body, res);

  const { _id: userId } = req.user;

  const fields = { "connections.$.updatedAt": new Date() };
  for (const field of ["name", "description", "url", "iconName"]) {
    if (Object.prototype.hasOwnProperty.call(req.body, field)) {
      fields[`connections.$.${field}`] = req.body[field];
    }
  }

  const response = await update(
    Customer,
    { userId, "connections._id": constructObjectId(id) },
    { $set: fields },
  );

  if (isEmpty(response)) {
    throwError(ErrorKind.unableToUpdateData);
  }

  return res.json(response).end();
};

const patchConnectionOrderHandler = async (req, res) => {
  const ids = req.body?.connectionIds;
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string" || !validateObjectId(id, false)) || new Set(ids).size !== ids.length) {
    return res.status(400).json({ message: "Provide unique connection IDs." });
  }
  const customer = await Customer.findOne({ userId: req.user._id }).lean();
  if (!customer) return res.status(404).json({ message: "Profile not found." });
  const connections = customer.connections || [];
  const byId = new Map(connections.map((connection) => [String(connection._id), connection]));
  if (ids.length !== connections.length || ids.some((id) => !byId.has(id))) {
    return res.status(409).json({ message: "Your links changed. Refresh and try again." });
  }
  const updated = await Customer.findOneAndUpdate(
    { _id: customer._id, connections },
    { $set: { connections: ids.map((id) => byId.get(id)), updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) return res.status(409).json({ message: "Your links changed. Refresh and try again." });
  return res.json(updated);
};

module.exports = {
  getCustomerDetailsHandler,
  getCustomersHandler,
  patchConnectionHandler,
  patchConnectionOrderHandler,
  postCustomerHandler,
  deleteConnectionHandler,
  patchEditConnectionHandler,
  patchCustomerProfileHandler,
};
