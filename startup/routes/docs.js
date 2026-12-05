const openapi = require("../../openapi.json");

const httpMethods = ["get", "post", "put", "patch", "delete"];

function resolve(reference) {
  if (!reference?.$ref) return reference;

  const [, , section, name] = reference.$ref.split("/");
  return openapi.components[section][name];
}

function exampleFor(definition) {
  const schema = resolve(definition);
  if (schema?.example !== undefined) return schema.example;
  if (schema?.type === "array") {
    const item = resolve(schema.items);
    if (item.example !== undefined) return [item.example];
  }
}

const operations = Object.entries(openapi.paths).flatMap(([path, item]) =>
  httpMethods.flatMap((method) => {
    const operation = item[method];
    if (!operation) return [];

    const request = operation.requestBody?.content["application/json"]?.schema;
    return [{
      path,
      method,
      id: operation.operationId,
      tag: operation.tags[0],
      summary: operation.summary,
      description: operation.description,
      access: operation["x-access"],
      parameters: (item.parameters ?? []).map(resolve),
      request: resolve(request),
      responses: Object.entries(operation.responses).map(([status, definition]) => {
        const response = resolve(definition);
        return {
          status,
          description: response.description,
          example: exampleFor(response.content?.["application/json"]?.schema),
        };
      }),
    }];
  }),
);

const groups = openapi.tags.map((tag) => ({
  ...tag,
  id: tag.name.toLowerCase(),
  operations: operations.filter((operation) => operation.tag === tag.name),
}));

module.exports = function initDocumentation(app) {
  app.get("/", (_, res) => {
    res.render("index.ejs", { baseUrl: openapi.servers[0].url, groups });
  });

  app.get("/openapi.json", (_, res) => res.json(openapi));
};
