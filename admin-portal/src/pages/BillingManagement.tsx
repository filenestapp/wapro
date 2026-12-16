import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Col, Empty, Progress, Row, Segmented, Select, Skeleton, Space, Tag, Typography } from 'antd';
import { CheckOutlined, CreditCardOutlined, ReloadOutlined } from '@ant-design/icons';
import { useSearchParams } from 'react-router-dom';
import apiService, { type BillingInterval, type PaidPlanCode, type SubscriptionSnapshot } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import PageHeader from '../components/portal/PageHeader';
import { findPlan, formatPlanPrice, isPaidPlanCode, parseBillingInterval, planCatalog } from '../config/billingPlans';

const { Text, Title } = Typography;

const DAY_MS = 24 * 60 * 60 * 1000;

const statusPresentation: Record<string, { color: string; label: string }> = {
  active: { color: 'green', label: 'Active' },
  trialing: { color: 'blue', label: 'Trial' },
  past_due: { color: 'orange', label: 'Past due' },
  unpaid: { color: 'red', label: 'Unpaid' },
  canceled: { color: 'default', label: 'Canceled' },
  incomplete: { color: 'orange', label: 'Incomplete' },
  incomplete_expired: { color: 'default', label: 'Expired' },
};

const planTagColor: Record<string, string> = { free: 'default', pro: 'blue', business: 'purple' };

const formatDate = (value?: string | null) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString();
};

const trialDaysLeft = (trialEndsAt?: string | null) => {
  if (!trialEndsAt) return null;
  const end = new Date(trialEndsAt).getTime();
  if (Number.isNaN(end)) return null;
  return Math.max(0, Math.ceil((end - Date.now()) / DAY_MS));
};

const percent = (used: number, limit: number) => (limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0);

const BillingManagement: React.FC = () => {
  const { isSuperAdmin, user, hasPermission } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [subscription, setSubscription] = useState<SubscriptionSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [billingInterval, setBillingInterval] = useState<BillingInterval>(() => parseBillingInterval(searchParams.get('interval')));
  const [tenants, setTenants] = useState<{ id: number; name: string }[]>([]);
  const [tenantId, setTenantId] = useState<number | undefined>(undefined);

  const checkoutState = searchParams.get('checkout');
  const requestedPlanCode = searchParams.get('plan');
  const requestedPlan = isPaidPlanCode(requestedPlanCode) ? requestedPlanCode : null;
  // Super admins can inspect any tenant's subscription but cannot purchase on its behalf.
  const readOnly = isSuperAdmin;

  const loadSubscription = useCallback(async () => {
    if (isSuperAdmin && !tenantId) {
      setSubscription(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      setSubscription(await apiService.getBillingSubscription(isSuperAdmin ? tenantId : undefined));
    } catch (err: any) {
      setSubscription(null);
      setLoadError(err?.message || 'Failed to load subscription');
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin, tenantId]);

  useEffect(() => {
    loadSubscription();
  }, [loadSubscription]);

  const canListTenants = isSuperAdmin && hasPermission('tenants:list');
  useEffect(() => {
    if (!canListTenants) return;
    apiService
      .getTenants(1, 100)
      .then(response => setTenants((response.data || []).map((tenant: any) => ({ id: tenant.id, name: tenant.name }))))
      .catch((err: any) => setLoadError(err?.message || 'Failed to load tenants'));
  }, [canListTenants]);

  const clearParams = (...keys: string[]) => {
    const next = new URLSearchParams(searchParams);
    keys.forEach(key => next.delete(key));
    setSearchParams(next, { replace: true });
  };

  const billingUrl = (query = '') => `${window.location.origin}/billing${query}`;

  const startCheckout = async (planCode: PaidPlanCode) => {
    setActionError(null);
    setPendingAction(`checkout:${planCode}`);
    try {
      const { checkoutUrl } = await apiService.createBillingCheckoutSession({
        planCode,
        interval: billingInterval,
        quantity: 1,
        successUrl: billingUrl('?checkout=success'),
        cancelUrl: billingUrl('?checkout=canceled'),
      });
      window.location.assign(checkoutUrl);
    } catch (err: any) {
      setActionError(err?.message || 'Could not start checkout. Please try again.');
      setPendingAction(null);
    }
  };

  const openPortal = async () => {
    setActionError(null);
    setPendingAction('portal');
    try {
      const { portalUrl } = await apiService.createBillingPortalSession(billingUrl());
      window.location.assign(portalUrl);
    } catch (err: any) {
      setActionError(err?.message || 'Could not open the billing portal. Please try again.');
      setPendingAction(null);
    }
  };

  const currentPlanCode = subscription?.effectivePlanCode || subscription?.planCode || 'free';
  // Once a Stripe subscription exists, plan changes go through the Stripe portal to avoid duplicate subscriptions.
  const manageViaPortal = !!subscription?.hasStripeCustomer && subscription.planCode !== 'free';
  const daysLeft = subscription?.status === 'trialing' ? trialDaysLeft(subscription.trialEndsAt) : null;
  const status = subscription ? statusPresentation[subscription.status] || { color: 'default', label: subscription.status } : null;
  const requestedPlanEntry = requestedPlan ? findPlan(requestedPlan) : undefined;

  const scopeLabel = useMemo(() => {
    if (isSuperAdmin) return tenantId ? tenants.find(t => t.id === tenantId)?.name || `Tenant #${tenantId}` : undefined;
    return user?.tenantName || user?.tenantCode;
  }, [isSuperAdmin, tenantId, tenants, user]);

  const renderPlanAction = (planCode: string) => {
    if (readOnly) return null;
    if (planCode === currentPlanCode) {
      return <Button block disabled icon={<CheckOutlined />}>Current plan</Button>;
    }
    if (planCode === 'free') {
      return manageViaPortal ? (
        <Button block onClick={openPortal} loading={pendingAction === 'portal'} disabled={!!pendingAction}>
          Downgrade in billing portal
        </Button>
      ) : null;
    }
    if (manageViaPortal) {
      return (
        <Button block onClick={openPortal} loading={pendingAction === 'portal'} disabled={!!pendingAction}>
          Change plan in billing portal
        </Button>
      );
    }
    return (
      <Button
        block
        type="primary"
        onClick={() => startCheckout(planCode as PaidPlanCode)}
        loading={pendingAction === `checkout:${planCode}`}
        disabled={!!pendingAction}
      >
        Upgrade to {findPlan(planCode)?.name}
      </Button>
    );
  };

  return (
    <div className="portal-responsive-page">
      <PageHeader
        eyebrow="Workspace"
        title="Billing"
        description="Your plan, usage, and invoices."
        scopeLabel={scopeLabel}
        actions={
          <>
            {isSuperAdmin && (
              <Select
                placeholder="Select tenant"
                style={{ width: 220 }}
                value={tenantId}
                onChange={setTenantId}
                options={tenants.map(tenant => ({ value: tenant.id, label: tenant.name }))}
                showSearch
                optionFilterProp="label"
              />
            )}
            {!readOnly && subscription?.hasStripeCustomer && (
              <Button icon={<CreditCardOutlined />} onClick={openPortal} loading={pendingAction === 'portal'} disabled={!!pendingAction}>
                Manage billing &amp; invoices
              </Button>
            )}
            <Button icon={<ReloadOutlined />} onClick={loadSubscription} loading={loading}>
              Refresh
            </Button>
          </>
        }
      />

      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        {checkoutState === 'success' && (
          <Alert
            type="success"
            showIcon
            closable
            onClose={() => clearParams('checkout')}
            message="Payment received. Thank you!"
            description="Your plan updates as soon as Stripe confirms the payment, which usually takes a few seconds. Use Refresh if the new plan does not show yet."
          />
        )}
        {checkoutState === 'canceled' && (
          <Alert
            type="warning"
            showIcon
            closable
            onClose={() => clearParams('checkout')}
            message="Checkout canceled"
            description="No payment was taken and your plan has not changed."
          />
        )}
        {!readOnly && requestedPlanEntry && !checkoutState && currentPlanCode !== requestedPlanEntry.code && !manageViaPortal && (
          <Alert
            type="info"
            showIcon
            closable
            onClose={() => clearParams('plan', 'interval')}
            message={`You picked ${requestedPlanEntry.name} (${billingInterval === 'year' ? 'yearly' : 'monthly'})`}
            description="Your workspace is ready. Continue to secure checkout to activate the plan."
            action={
              <Button
                type="primary"
                onClick={() => startCheckout(requestedPlanEntry.code as PaidPlanCode)}
                loading={pendingAction === `checkout:${requestedPlanEntry.code}`}
                disabled={!!pendingAction}
              >
                Continue to checkout
              </Button>
            }
          />
        )}
        {readOnly && (
          <Alert type="info" showIcon message="Read-only view. Plans are purchased by each workspace's own admins." />
        )}
        {loadError && (
          <Alert
            type="error"
            showIcon
            message="Could not load billing details"
            description={loadError}
            action={<Button size="small" onClick={loadSubscription}>Retry</Button>}
          />
        )}
        {actionError && (
          <Alert type="error" showIcon closable onClose={() => setActionError(null)} message={actionError} />
        )}

        {loading ? (
          <Card className="portal-card"><Skeleton active paragraph={{ rows: 4 }} /></Card>
        ) : subscription ? (
          <Card className="portal-card">
            <Row gutter={[24, 24]}>
              <Col xs={24} md={8}>
                <Text type="secondary">Current plan</Text>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                  <Title level={3} style={{ margin: 0 }}>{subscription.planName || findPlan(currentPlanCode)?.name}</Title>
                  <Tag color={planTagColor[currentPlanCode]}>{findPlan(currentPlanCode)?.name || currentPlanCode}</Tag>
                  {status && <Tag color={status.color}>{status.label}</Tag>}
                </div>
                <Space direction="vertical" size={2} style={{ marginTop: 8 }}>
                  {daysLeft !== null && (
                    <Text strong>
                      {daysLeft === 0 ? 'Trial ends today' : `${daysLeft} day${daysLeft === 1 ? '' : 's'} left in trial`}
                      {formatDate(subscription.trialEndsAt) && ` (ends ${formatDate(subscription.trialEndsAt)})`}
                    </Text>
                  )}
                  {subscription.billingInterval && subscription.planCode !== 'free' && (
                    <Text type="secondary">Billed {subscription.billingInterval === 'year' ? 'yearly' : 'monthly'}</Text>
                  )}
                  {formatDate(subscription.currentPeriodEnd) && (
                    <Text type="secondary">
                      {subscription.cancelAtPeriodEnd ? 'Cancels on ' : 'Renews on '}
                      {formatDate(subscription.currentPeriodEnd)}
                    </Text>
                  )}
                </Space>
              </Col>
              <Col xs={24} md={8}>
                <Text type="secondary">WhatsApp seats</Text>
                <Title level={3} style={{ margin: '8px 0 4px' }}>
                  {subscription.seatsUsed} / {subscription.seatLimit}
                </Title>
                <Progress
                  percent={percent(subscription.seatsUsed, subscription.seatLimit)}
                  status={subscription.seatsUsed > subscription.seatLimit ? 'exception' : 'normal'}
                  showInfo={false}
                />
              </Col>
              <Col xs={24} md={8}>
                <Text type="secondary">AI credits this month</Text>
                <Title level={3} style={{ margin: '8px 0 4px' }}>
                  {subscription.aiCreditsUsed.toLocaleString()} / {subscription.aiCreditsLimit.toLocaleString()}
                </Title>
                <Progress
                  percent={percent(subscription.aiCreditsUsed, subscription.aiCreditsLimit)}
                  status={subscription.aiCreditsRemaining <= 0 ? 'exception' : 'normal'}
                  showInfo={false}
                />
                <Text type="secondary">{subscription.aiCreditsRemaining.toLocaleString()} credits remaining</Text>
              </Col>
            </Row>
          </Card>
        ) : !loadError ? (
          <Card className="portal-card">
            <Empty description={isSuperAdmin ? 'Select a tenant to view its subscription.' : 'No subscription details available.'} />
          </Card>
        ) : null}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <Title level={4} style={{ margin: 0 }}>Plans</Title>
          <Segmented<BillingInterval>
            value={billingInterval}
            onChange={setBillingInterval}
            options={[
              { label: 'Monthly', value: 'month' },
              { label: 'Yearly (save ~20%)', value: 'year' },
            ]}
          />
        </div>

        <Row gutter={[16, 16]}>
          {planCatalog.map(plan => {
            const price = formatPlanPrice(plan, billingInterval);
            const isCurrent = !!subscription && plan.code === currentPlanCode;
            const isRequested = plan.code === requestedPlan;
            return (
              <Col xs={24} md={8} key={plan.code}>
                <Card
                  className="portal-card"
                  style={{ height: '100%', borderColor: isCurrent || isRequested ? '#2563EB' : undefined }}
                  styles={{ body: { display: 'flex', flexDirection: 'column', gap: 12, height: '100%' } }}
                >
                  <Space align="center" wrap>
                    <Title level={4} style={{ margin: 0 }}>{plan.name}</Title>
                    {isCurrent && <Tag color="blue">Current</Tag>}
                  </Space>
                  <Text type="secondary">{plan.tagline}</Text>
                  <div>
                    <span style={{ fontSize: 32, fontWeight: 600 }}>{price.amount}</span>
                    <Text type="secondary">{price.suffix}</Text>
                  </div>
                  <ul style={{ paddingInlineStart: 18, margin: 0, flex: 1 }}>
                    <li>{plan.seatsLabel}</li>
                    <li>{plan.aiCreditsMonthly.toLocaleString()} AI credits / month</li>
                    <li>{plan.storageLabel}</li>
                    {plan.highlights.map(item => <li key={item}>{item}</li>)}
                  </ul>
                  {subscription && renderPlanAction(plan.code)}
                </Card>
              </Col>
            );
          })}
        </Row>
      </Space>
    </div>
  );
};

export default BillingManagement;
