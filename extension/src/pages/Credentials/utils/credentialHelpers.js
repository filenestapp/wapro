export const initialFormState = {
  name: '',
  type: 'basic',
  description: '',
  username: '',
  password: '',
  token: '',
  apiKeyName: '',
  apiKeyValue: '',
  apiKeyLocation: 'header'
};

export const buildFormStateFromCredential = (credential) => ({
  name: credential.name,
  type: credential.type,
  description: credential.description || '',
  username: credential.username || '',
  password: credential.password || '',
  token: credential.token || '',
  apiKeyName: credential.apiKeyName || '',
  apiKeyValue: credential.apiKeyValue || '',
  apiKeyLocation: credential.apiKeyLocation || 'header'
});

export const buildCredentialPayload = (formData) => {
  const payload = {
    name: formData.name,
    type: formData.type,
    description: formData.description,
  };

  if (formData.type === 'basic') {
    payload.username = formData.username;
    payload.password = formData.password;
  } else if (formData.type === 'bearer') {
    payload.token = formData.token;
  } else if (formData.type === 'apiKey') {
    payload.apiKeyName = formData.apiKeyName;
    payload.apiKeyValue = formData.apiKeyValue;
    payload.apiKeyLocation = formData.apiKeyLocation;
  }

  return payload;
};

export const getCredentialTypeLabel = (t, type) => {
  if (type === 'basic') {
    return t('basicAuth');
  }
  if (type === 'bearer') {
    return t('bearerToken');
  }
  return t('apiKey');
};
