import { createContext, ReactNode, useContext } from 'react';
import { defaultExtensionOperations, defaultExtensionPages } from '../config/extensionPermissions';

type ExtensionPermissionContextValue = {
  pagePermissions: Record<string, boolean>;
  operationPermissions: Record<string, boolean>;
  hasPage: (pageKey: string) => boolean;
  hasOperation: (operationKey: string) => boolean;
};

const ExtensionPermissionContext = createContext<ExtensionPermissionContextValue>({
  pagePermissions: defaultExtensionPages,
  operationPermissions: defaultExtensionOperations,
  hasPage: (pageKey) => defaultExtensionPages[pageKey] !== false,
  hasOperation: (operationKey) => defaultExtensionOperations[operationKey] !== false,
});

type ExtensionPermissionProviderProps = {
  pagePermissions: Record<string, boolean>;
  operationPermissions: Record<string, boolean>;
  children: ReactNode;
};

export function ExtensionPermissionProvider({
  pagePermissions,
  operationPermissions,
  children,
}: ExtensionPermissionProviderProps): JSX.Element {
  const normalizedPages = {
    ...defaultExtensionPages,
    ...pagePermissions,
  };
  const normalizedOperations = {
    ...defaultExtensionOperations,
    ...operationPermissions,
  };

  return (
    <ExtensionPermissionContext.Provider
      value={{
        pagePermissions: normalizedPages,
        operationPermissions: normalizedOperations,
        hasPage: (pageKey) => normalizedPages[pageKey] !== false,
        hasOperation: (operationKey) => normalizedOperations[operationKey] !== false,
      }}
    >
      {children}
    </ExtensionPermissionContext.Provider>
  );
}

export const useExtensionPermissions = (): ExtensionPermissionContextValue => useContext(ExtensionPermissionContext);
