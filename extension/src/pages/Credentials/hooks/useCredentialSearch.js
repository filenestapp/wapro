import { useMemo, useState } from 'react';

export const useCredentialSearch = (credentials) => {
  const [searchTerm, setSearchTerm] = useState('');

  const filteredCredentials = useMemo(() => {
    const term = searchTerm.toLowerCase();
    return credentials.filter(credential => (
      credential.name.toLowerCase().includes(term) ||
      (credential.description && credential.description.toLowerCase().includes(term))
    ));
  }, [credentials, searchTerm]);

  return {
    searchTerm,
    setSearchTerm,
    filteredCredentials,
  };
};

export default useCredentialSearch;
