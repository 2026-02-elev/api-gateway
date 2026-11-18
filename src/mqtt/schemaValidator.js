const Ajv2020 = require('ajv/dist/2020');
const addFormats = require('ajv-formats');

const schemas = {
  telemetry: require('../../schemas/normalized_sample_v1.schema.json'),
  events: require('../../schemas/fault_event_v1.schema.json'),
  ai_prediction: require('../../schemas/ai_prediction_v1.schema.json'),
  selftest: require('../../schemas/selftest_report_v1.schema.json'),
  diagnostics: require('../../schemas/diagnostic_record_v1.schema.json'),
};

const ajv = new Ajv2020({ 
  allErrors: true, 
  strict: false
});
addFormats(ajv);

const validators = Object.fromEntries(
  Object.entries(schemas).map(([kind, schema]) => [kind, ajv.compile(schema)])
);

function validateMessage(kind, data) {
  const schemaKind = 
    kind === 'events' && data?.schema_version === 'ai_prediction_v1'
      ? 'ai_prediction'
      : kind; 

  const validate = validators[schemaKind];

  if (!validate) {
    return {
      valid: false,
      errors: [`Unsupported message type: ${schemaKind}`],
    };
  }

  const valid = validate(data);

  return {
    valid,
    errors: valid
      ? []
      : (validate.errors || []).map((error) =>
          `${error.instancePath || '/'} ${error.message}`
        ),
  };
}

module.exports = { validateMessage };