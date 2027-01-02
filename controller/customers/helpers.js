const mongoose = require("mongoose");

const checkIfConnectionExists = (id, customerDetails) => {
  return customerDetails?.connections?.some(
    (connection) => connection._id.toString() === id
  );
};

const getObjectIdTimestamp = (value) => {
  if (!value) return null;
  if (typeof value.getTimestamp === "function") {
    const timestamp = value.getTimestamp();
    return timestamp instanceof Date && !Number.isNaN(timestamp.getTime())
      ? timestamp
      : null;
  }
  const str = String(value);
  if (/^[a-f\d]{24}$/i.test(str)) {
    return new mongoose.Types.ObjectId(str).getTimestamp();
  }
  return null;
};

const resolveCustomerCreatedAt = (customer) => {
  const isDefaulted =
    typeof customer?.$isDefault === "function" &&
    customer.$isDefault("createdAt");

  if (!isDefaulted && customer?.createdAt) {
    const parsed = new Date(customer.createdAt);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }

  return (
    getObjectIdTimestamp(customer?.userId?._id) ||
    getObjectIdTimestamp(customer?.userId) ||
    getObjectIdTimestamp(customer?._id)
  );
};

module.exports = {
  checkIfConnectionExists,
  getObjectIdTimestamp,
  resolveCustomerCreatedAt,
};
