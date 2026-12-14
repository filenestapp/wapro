import React from 'react';
import { Collapse, Space, Tag } from 'antd';
import { getPermissionModuleLabel, permissionModules } from '../../config/permissionCatalog';

export interface MatrixPermission {
  id: number;
  name: string;
  displayName: string;
  resource: string;
  action: string;
  description?: string;
}

interface PermissionMatrixProps {
  permissions: MatrixPermission[];
  renderActions?: (permission: MatrixPermission) => React.ReactNode;
}

const PermissionMatrix: React.FC<PermissionMatrixProps> = ({ permissions, renderActions }) => {
  const catalogResourceKeys = new Set(permissionModules.map(module => module.key));
  const grouped = permissionModules
    .map(module => ({
      module,
      permissions: permissions.filter(permission => permission.resource === module.key),
    }))
    .filter(group => group.permissions.length > 0);
  const otherPermissions = permissions.filter(permission => !catalogResourceKeys.has(permission.resource));
  const groups = otherPermissions.length > 0
    ? [
        ...grouped,
        {
          module: {
            key: 'other',
            label: 'Other',
          },
          permissions: otherPermissions,
        },
      ]
    : grouped;

  return (
    <div className="portal-card portal-permission-matrix">
      <Collapse
        bordered={false}
        items={groups.map(group => ({
          key: group.module.key,
          label: (
            <Space>
              <strong>{group.module.label}</strong>
              <Tag>{group.permissions.length} permissions</Tag>
            </Space>
          ),
          children: (
            <div className="portal-permission-matrix__rows">
              {group.permissions.map(permission => (
                <div className="portal-permission-matrix__row" key={permission.id}>
                  <div>
                    <strong>{permission.displayName || permission.name}</strong>
                    <div className="portal-code">{permission.name}</div>
                    <small>{permission.description || `${getPermissionModuleLabel(permission.resource)} ${permission.action}`}</small>
                  </div>
                  <Space wrap>
                    <Tag color="blue">{permission.action}</Tag>
                    <Tag>{permission.resource}</Tag>
                    {renderActions?.(permission)}
                  </Space>
                </div>
              ))}
            </div>
          ),
        }))}
      />
    </div>
  );
};

export default PermissionMatrix;
