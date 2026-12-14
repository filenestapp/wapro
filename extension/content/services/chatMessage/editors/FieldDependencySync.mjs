export function getFieldKey(field) {
  return field?.originalKey || field?.key || '';
}

export function getDependentFieldUpdates(changedKey, changedValue, fields) {
  return (fields || [])
    .filter(field => field?.dependsOn === changedKey && field?.valuesByDependency)
    .map(field => {
      const update = {
        key: getFieldKey(field),
        value: field.valuesByDependency[changedValue] ?? '',
      };
      const options = field.optionsByDependency?.[changedValue];
      if (Array.isArray(options)) {
        update.options = options;
      }
      return update;
    });
}
