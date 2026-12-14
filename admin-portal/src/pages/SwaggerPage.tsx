import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Space, Statistic, message } from 'antd';
import { CopyOutlined, DownloadOutlined, ReloadOutlined } from '@ant-design/icons';
import SwaggerUIBundle from 'swagger-ui-dist/swagger-ui-bundle';
import SwaggerUIStandalonePreset from 'swagger-ui-dist/swagger-ui-standalone-preset';
import 'swagger-ui-dist/swagger-ui.css';

import apiService, { getApiBaseUrl } from '../services/api';

const apiBaseURL = getApiBaseUrl();

const SwaggerPage: React.FC = () => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [spec, setSpec] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [uiLoading, setUiLoading] = useState(false);

  const json = useMemo(() => spec ? JSON.stringify(spec, null, 2) : '', [spec]);
  const pathCount = spec?.paths ? Object.keys(spec.paths).length : 0;

  useEffect(() => {
    loadSpec();
  }, []);

  useEffect(() => {
    if (!spec || !containerRef.current) return;

    let cancelled = false;
    const renderSwagger = async () => {
      setUiLoading(true);
      try {
        if (cancelled || !containerRef.current) return;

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
      } catch (error: any) {
        message.error(error.message || 'Failed to load Swagger UI');
      } finally {
        if (!cancelled) {
          setUiLoading(false);
        }
      }
    };

    renderSwagger();
    return () => {
      cancelled = true;
    };
  }, [spec]);

  const loadSpec = async () => {
    setLoading(true);
    try {
      const data = await apiService.getAdminOpenAPI();
      setSpec({
        ...data,
        servers: [{ url: apiBaseURL }],
      });
    } catch (error: any) {
      message.error(error.message || 'Failed to load OpenAPI spec');
    } finally {
      setLoading(false);
    }
  };

  const copyJSON = async () => {
    await navigator.clipboard.writeText(json);
    message.success('OpenAPI JSON copied');
  };

  const downloadJSON = () => {
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'admin-openapi.json';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <main className="swagger-standalone">
      <section className="swagger-standalone__hero">
        <div>
          <div className="swagger-standalone__eyebrow">Developer Access</div>
          <h1>WA Plus Admin API Explorer</h1>
          <p>Public OpenAPI documentation for admin portal APIs. Protected business endpoints still require Bearer token or X-Admin-API-Key in Swagger Authorize.</p>
        </div>
      </section>
      <div className="portal-card portal-api-explorer">
        <div className="portal-api-explorer__toolbar">
          <Space wrap>
            <Button icon={<ReloadOutlined />} onClick={loadSpec} loading={loading}>Refresh</Button>
            <Button icon={<CopyOutlined />} onClick={copyJSON} disabled={!json}>Copy JSON</Button>
            <Button icon={<DownloadOutlined />} onClick={downloadJSON} disabled={!json}>Download</Button>
          </Space>
        </div>
        <Alert
          type="info"
          showIcon
          message="This documentation page is public. Use the Swagger Authorize button only when you need to try protected admin APIs."
          style={{ marginBottom: 16 }}
        />
        <Space style={{ marginBottom: 16 }} wrap>
          <Statistic title="OpenAPI Version" value={spec?.openapi || '-'} />
          <Statistic title="Paths" value={pathCount} />
          <Statistic title="API Server" value={apiBaseURL} />
        </Space>
        {uiLoading && <Alert type="info" showIcon message="Loading Swagger UI..." style={{ marginBottom: 16 }} />}
        <div ref={containerRef} style={{ minHeight: 640 }} />
      </div>
    </main>
  );
};

export default SwaggerPage;
