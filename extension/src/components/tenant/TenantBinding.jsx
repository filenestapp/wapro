import React, { useState } from 'react';
import { Building2, Link2, AlertCircle, CheckCircle, Loader2 } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { useToast } from '../../hooks/useToast';
import { authService } from '../../services/authService';

const TenantBinding = ({ currentTenant, onTenantBound }) => {
  const { t } = useTranslation();
  const { success, error } = useToast();
  const [tenantCode, setTenantCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [tenantInfo, setTenantInfo] = useState(null);
  const [step, setStep] = useState('input'); // 'input', 'verify', 'binding'

  const handleCodeChange = (e) => {
    const code = e.target.value.toUpperCase();
    setTenantCode(code);
    setTenantInfo(null);
    setStep('input');
  };

  const verifyTenantCode = async () => {
    if (!tenantCode.trim()) {
      error(t('tenant.error.codeRequired'), '');
      return;
    }

    setVerifying(true);
    try {
      const info = await authService.getTenantInfo(tenantCode);
      setTenantInfo(info);
      setStep('verify');
      success(t('tenant.verify.success'), '');
    } catch (err) {
      error(t('tenant.error.notFound'), '');
      setTenantInfo(null);
      setStep('input');
    } finally {
      setVerifying(false);
    }
  };

  const handleBindToTenant = async () => {
    if (!tenantInfo) return;

    setLoading(true);
    setStep('binding');

    try {
      const result = await authService.bindToTenant(tenantCode);
      success(t('tenant.bind.success'), `${t('tenant.bound')}: ${result.tenant.name}`);

      // 通知父组件租户已绑定
      if (onTenantBound) {
        onTenantBound(result);
      }

      // 重置表单
      setTenantCode('');
      setTenantInfo(null);
      setStep('input');
    } catch (err) {
      error(t('tenant.bind.error'), '');
      setStep('verify');
    } finally {
      setLoading(false);
    }
  };

  const getCurrentTenantDisplay = () => {
    if (!currentTenant) {
      return (
        <div className="flex items-center space-x-3 p-4 bg-gray-50 dark:bg-gray-800 rounded-lg">
          <div className="flex-shrink-0">
            <Building2 className="w-8 h-8 text-gray-400" />
          </div>
          <div>
            <div className="font-medium text-gray-900 dark:text-gray-100">
              {t('tenant.none.title')}
            </div>
            <div className="text-sm text-gray-600 dark:text-gray-400">
              {t('tenant.none.description')}
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="flex items-center space-x-3 p-4 bg-green-50 dark:bg-green-900/20 rounded-lg border border-green-200 dark:border-green-800">
        <div className="flex-shrink-0">
          <Building2 className="w-8 h-8 text-green-600 dark:text-green-400" />
        </div>
        <div className="flex-1">
          <div className="font-medium text-green-900 dark:text-green-100">
            {currentTenant.name}
          </div>
          <div className="text-sm text-green-700 dark:text-green-300">
            {t('tenant.code')}: {currentTenant.code}
          </div>
        </div>
        <CheckCircle className="w-5 h-5 text-green-600 dark:text-green-400" />
      </div>
    );
  };

  return (
    <div className="card">
      <div className="flex items-center space-x-2 mb-6">
        <Building2 className="w-5 h-5 text-wa-green" />
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          {t('tenant.binding.title')}
        </h2>
      </div>

      {/* 当前租户状态 */}
      <div className="mb-6">
        <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100 mb-3">
          {t('tenant.current.title')}
        </h3>
        {getCurrentTenantDisplay()}
      </div>

      {/* 绑定新租户 */}
      {!currentTenant && (
        <div>
          <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100 mb-3">
            {t('tenant.bind.title')}
          </h3>

          <div className="space-y-4">
            {/* 输入租户代码 */}
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                {t('tenant.code.label')}
              </label>
              <div className="flex space-x-3">
                <input
                  type="text"
                  value={tenantCode}
                  onChange={handleCodeChange}
                  placeholder={t('tenant.code.placeholder')}
                  className="input-field flex-1"
                  disabled={loading || verifying}
                  maxLength={32}
                />
                <button
                  onClick={verifyTenantCode}
                  disabled={!tenantCode.trim() || verifying || loading}
                  className="btn-secondary flex items-center"
                >
                  {verifying ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <AlertCircle className="w-4 h-4" />
                  )}
                  <span className="ml-2">{t('tenant.verify.button')}</span>
                </button>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                {t('tenant.code.help')}
              </p>
            </div>

            {/* 验证结果 */}
            {tenantInfo && step === 'verify' && (
              <div className="p-4 bg-blue-50 dark:bg-blue-900/20 rounded-lg border border-blue-200 dark:border-blue-800">
                <div className="flex items-start space-x-3">
                  <CheckCircle className="w-5 h-5 text-blue-600 dark:text-blue-400 mt-0.5 flex-shrink-0" />
                  <div className="flex-1">
                    <div className="font-medium text-blue-900 dark:text-blue-100 mb-1">
                      {t('tenant.verify.found')}
                    </div>
                    <div className="text-sm text-blue-800 dark:text-blue-200 mb-3">
                      <strong>{tenantInfo.name}</strong>
                    </div>
                    <div className="text-sm text-blue-700 dark:text-blue-300 mb-4">
                      {t('tenant.verify.confirm')}
                    </div>
                    <div className="flex space-x-3">
                      <button
                        onClick={handleBindToTenant}
                        disabled={loading}
                        className="btn-primary flex items-center text-sm"
                      >
                        {loading ? (
                          <Loader2 className="w-4 h-4 animate-spin mr-2" />
                        ) : (
                          <Link2 className="w-4 h-4 mr-2" />
                        )}
                        {t('tenant.bind.confirm')}
                      </button>
                      <button
                        onClick={() => {
                          setStep('input');
                          setTenantInfo(null);
                        }}
                        disabled={loading}
                        className="btn-secondary text-sm"
                      >
                        {t('cancel')}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 绑定进行中 */}
            {step === 'binding' && (
              <div className="p-4 bg-gray-50 dark:bg-gray-800 rounded-lg">
                <div className="flex items-center space-x-3">
                  <Loader2 className="w-5 h-5 animate-spin text-wa-green" />
                  <div className="text-sm text-gray-700 dark:text-gray-300">
                    {t('tenant.bind.progress')}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 已绑定租户的说明 */}
      {currentTenant && (
        <div className="p-4 bg-blue-50 dark:bg-blue-900/20 rounded-lg border-l-4 border-blue-500">
          <div className="flex">
            <AlertCircle className="w-5 h-5 text-blue-500 mr-3 mt-0.5 flex-shrink-0" />
            <div className="text-sm">
              <p className="text-blue-800 dark:text-blue-200 font-medium mb-1">
                {t('tenant.bound.notice')}
              </p>
              <p className="text-blue-700 dark:text-blue-300">
                {t('tenant.bound.description')}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default TenantBinding;