import React, { useCallback, useEffect, useRef, useState } from 'react';
import { App, Button, Spin } from 'antd';
import { CopyOutlined, DownloadOutlined } from '@ant-design/icons';
import SwaggerUIBundle from 'swagger-ui-dist/swagger-ui-bundle';
import SwaggerUIStandalonePreset from 'swagger-ui-dist/swagger-ui-standalone-preset';
import 'swagger-ui-dist/swagger-ui.css';

import apiService, { getApiBaseUrl } from '../services/api';
import { useT } from '../i18n/useT';
import EmptyState from '../components/portal/EmptyState';
import PageHeader from '../components/portal/PageHeader';

const SwaggerPage: React.FC = () => {
  const t = useT();
  const { message } = App.useApp();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [spec, setSpec] = useState<Record<string, unknown> | null>(null);
  const [failed, setFailed] = useState(false);

  const loadSpec = useCallback(async () => {
    setFailed(false);
    try {
      const data = await apiService.getAdminOpenAPI();
      setSpec({ ...data, servers: [{ url: getApiBaseUrl() }] });
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    loadSpec();
  }, [loadSpec]);

  useEffect(() => {
    if (!spec || !containerRef.current) return;
    SwaggerUIBundle({
      spec,
      domNode: containerRef.current,
      deepLinking: true,
      persistAuthorization: false,
      presets: [
        SwaggerUIBundle.presets.apis,
        SwaggerUIStandalonePreset,
      ],
      layout: 'BaseLayout',
    });
  }, [spec]);

  const copyJSON = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(spec, null, 2));
      message.success(t('apiDocs.copied'));
    } catch {
      message.error(t('apiDocs.copyFailed'));
    }
  };

  const downloadJSON = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(spec, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'admin-openapi.json';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <main className="portal-api-docs">
      <PageHeader
        title={t('apiDocs.title')}
        description={t('apiDocs.help')}
        actions={(
          <>
            <Button icon={<CopyOutlined />} onClick={copyJSON} disabled={!spec}>{t('apiDocs.copy')}</Button>
            <Button icon={<DownloadOutlined />} onClick={downloadJSON} disabled={!spec}>{t('apiDocs.download')}</Button>
          </>
        )}
      />
      {failed ? (
        <EmptyState title={t('common.loadFailed')} actionLabel={t('common.retry')} onAction={loadSpec} />
      ) : (
        <Spin spinning={!spec}>
          {/* Swagger UI has light colors only. */}
          <div className="portal-api-docs__content" ref={containerRef} />
        </Spin>
      )}
    </main>
  );
};

export default SwaggerPage;
