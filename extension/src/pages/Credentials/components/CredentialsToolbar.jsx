import React from 'react';
import { Search } from 'lucide-react';

const CredentialsToolbar = ({ t, searchTerm, onSearchChange }) => (
  <div className="flex flex-col sm:flex-row gap-4 mb-6">
    <div className="flex-1 relative">
      <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" size={20} />
      <input
        type="text"
        placeholder={t('searchCredentials')}
        value={searchTerm}
        onChange={(e) => onSearchChange(e.target.value)}
        className="input-field pl-10 w-full"
      />
    </div>
  </div>
);

export default CredentialsToolbar;
