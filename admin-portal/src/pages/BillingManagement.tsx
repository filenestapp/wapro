import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Col, InputNumber, Progress, Row, Segmented, Select, Skeleton, Space, Tag, Typography } from 'antd';
import { CheckOutlined, CreditCardOutlined, ReloadOutlined } from '@ant-design/icons';
import { useIntl } from 'react-intl';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import apiService, { ApiError, type BillingInterval, type PaidPlanCode, type SubscriptionSnapshot } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import PageHeader from '../components/portal/PageHeader';
import EmptyState from '../components/portal/EmptyState';
import { BUSINESS_SEATS, MAX_BUSINESS_SEATS, findPlan, formatBusinessPrice, formatPlanPrice, isPaidPlanCode, parseBillingInterval, planCatalog, planChange } from '../config/billingPlans';

const { Text, Title } = Typography;

const DAY_MS = 24 * 60 * 60 * 1000;

const statusPresentation: Record<string, { color: string; label: string }> = {
  active: { color: 'green', label: 'Active' },
  trialing: { color: 'purple', label: 'Trial' },
  past_due: { color: 'orange', label: 'Past due' },
  unpaid: { color: 'red', label: 'Unpaid' },
  canceled: { color: 'default', label: 'Canceled' },
  incomplete: { color: 'orange', label: 'Incomplete' },
  incomplete_expired: { color: 'default', label: 'Expired' },
};

// Refusals that name what the customer has to do first (contract §3.2).
const actionErrorIds: Record<string, string> = {
  SEAT_CHANGE_SCHEDULED: 'billing.error.changeScheduled',
  SUBSCRIPTION_PAYMENT_DUE: 'billing.error.paymentDue',
};

const planTagColor: Record<string, string> = { free: 'default', pro: 'purple', business: 'geekblue' };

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

const formatStorageMb = (mb: number) => {
  if (!Number.isFinite(mb) || mb <= 0) return '0 MB';
  if (mb >= 1024) {
    const gb = mb / 1024;
    return Number.isInteger(gb) ? `${gb} GB` : `${gb.toFixed(1)} GB`;
  }
  return `${Math.round(mb)} MB`;
};

interface BillingManagementProps {
  // Called with each plan read here, so the menu follows an upgrade.
  onSubscription?: (subscription: SubscriptionSnapshot) => void;
}

const BillingManagement: React.FC<BillingManagementProps> = ({ onSubscription }) => {
  const intl = useIntl();
  const { isSuperAdmin, user, hasPermission } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [subscription, setSubscription] = useState<SubscriptionSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  // Until the customer picks one, the prices show the interval of the link or of the current plan.
  const [pickedInterval, setPickedInterval] = useState<BillingInterval | null>(() => {
    const requested = searchParams.get('interval');
    return requested ? parseBillingInterval(requested) : null;
  });
  const [businessExtraSeats, setBusinessExtraSeats] = useState<number>(0);
  const [newSeats, setNewSeats] = useState<number | null>(null);
  const [tenants, setTenants] = useState<{ id: number; name: string }[]>([]);
  const [tenantId, setTenantId] = useState<number | undefined>(undefined);

  const checkoutState = searchParams.get('checkout');
  const requestedPlanCode = searchParams.get('plan');
  const requestedInterval = parseBillingInterval(searchParams.get('interval'));
  const requestedPlan = isPaidPlanCode(requestedPlanCode) ? requestedPlanCode : null;
  // Super admins can inspect any tenant's subscription but cannot purchase on its behalf.
  const readOnly = isSuperAdmin || !hasPermission('billing:manage');

  const loadSubscription = useCallback(async () => {
    if (isSuperAdmin && !tenantId) {
      setSubscription(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const next = await apiService.getBillingSubscription(isSuperAdmin ? tenantId : undefined);
      setSubscription(next);
      onSubscription?.(next);
    } catch (err: any) {
      setSubscription(null);
      setLoadError(err?.message || 'Failed to load subscription');
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin, onSubscription, tenantId]);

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

  // Back from the Stripe page: the browser may restore this page with its button still loading.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setPendingAction(null);
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  const clearParams = (...keys: string[]) => {
    const next = new URLSearchParams(searchParams);
    keys.forEach(key => next.delete(key));
    setSearchParams(next, { replace: true });
  };

  const billingUrl = (query = '') => `${window.location.origin}/billing${query}`;

  const showActionError = (err: any, fallback: string) => {
    const id = err instanceof ApiError ? actionErrorIds[String(err.code)] : undefined;
    setActionError(id ? intl.formatMessage({ id }) : err?.message || fallback);
    setPendingAction(null);
  };

  const { portal: manageViaPortal, upgrade: canUpgrade } = planChange(subscription);
  // Stripe shows a paid Pro customer the price difference and changes the same subscription.
  const paidPro = canUpgrade && subscription?.status === 'active';
  const yearlyPro = paidPro && subscription.billingInterval === 'year';
  // Stripe keeps a yearly Pro plan on yearly billing.
  const billingInterval = yearlyPro ? 'year' : pickedInterval ?? parseBillingInterval(subscription?.billingInterval);

  const startCheckout = async (planCode: PaidPlanCode, interval: BillingInterval = billingInterval) => {
    setActionError(null);
    setPendingAction(`checkout:${planCode}`);
    const quantity = planCode === 'business' ? BUSINESS_SEATS + businessExtraSeats : 1;
    try {
      const { checkoutUrl } = await apiService.createBillingCheckoutSession({
        planCode,
        interval,
        quantity,
        successUrl: billingUrl('?checkout=success'),
        cancelUrl: billingUrl('?checkout=canceled'),
      });
      window.location.assign(checkoutUrl);
    } catch (err: any) {
      showActionError(err, 'Could not start checkout. Please try again.');
    }
  };

  const openPortal = async () => {
    setActionError(null);
    setPendingAction('portal');
    try {
      const { portalUrl } = await apiService.createBillingPortalSession(billingUrl());
      window.location.assign(portalUrl);
    } catch (err: any) {
      showActionError(err, 'Could not open the billing portal. Please try again.');
    }
  };

  const changeSeats = async (seats: number) => {
    setActionError(null);
    setPendingAction('seats');
    try {
      const { portalUrl } = await apiService.createBillingSeatChange(seats, billingUrl());
      window.location.assign(portalUrl);
    } catch (err: any) {
      showActionError(err, 'Could not change the seats. Please try again.');
    }
  };

  const currentPlanCode = subscription?.effectivePlanCode || subscription?.planCode || 'free';
  const daysLeft = subscription?.status === 'trialing' ? trialDaysLeft(subscription.trialEndsAt) : null;
  const status = subscription ? statusPresentation[subscription.status] || { color: 'default', label: subscription.status } : null;
  const requestedPlanEntry = requestedPlan ? findPlan(requestedPlan) : undefined;

  const offerRequestedPlan = !readOnly && !!requestedPlanEntry && !checkoutState && currentPlanCode !== requestedPlanEntry.code && !manageViaPortal;

  // Sign-up with Business goes straight on to the payment. The request is router state, not part
  // of the URL, and is dropped at once, so a link or a return from Stripe cannot repeat it.
  const checkoutRequested = !!(location.state as { startCheckout?: boolean } | null)?.startCheckout;
  useEffect(() => {
    if (!subscription || !checkoutRequested) return;
    navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
    if (offerRequestedPlan && requestedPlanEntry) startCheckout(requestedPlanEntry.code as PaidPlanCode, requestedInterval);
  }, [subscription, checkoutRequested]);

  const storageLimitMb = subscription?.storageLimitMb ?? 0;
  const storageUsedMb = typeof subscription?.storageUsedMb === 'number'
    ? subscription.storageUsedMb
    : typeof subscription?.storageUsedBytes === 'number'
      ? Math.round((subscription.storageUsedBytes / (1024 * 1024)) * 10) / 10
      : null;

  const scopeLabel = useMemo(() => {
    if (isSuperAdmin) return tenantId ? tenants.find(t => t.id === tenantId)?.name || `Tenant #${tenantId}` : undefined;
    return user?.tenantName || user?.tenantCode;
  }, [isSuperAdmin, tenantId, tenants, user]);

  const renderSeatChange = (current: SubscriptionSnapshot) => {
    const seats = newSeats ?? current.seatLimit;
    const interval = parseBillingInterval(current.billingInterval);
    const overBooked = current.seatsUsed - seats;
    return (
      <Space direction="vertical" size="small" style={{ width: '100%' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div>
            <Text strong style={{ fontSize: 13 }}>Total seats</Text>
            <div className="portal-tabular-nums" style={{ fontSize: 12, color: 'var(--portal-muted)' }}>
              {formatBusinessPrice(seats, interval)}
            </div>
          </div>
          <InputNumber
            min={BUSINESS_SEATS}
            max={MAX_BUSINESS_SEATS}
            precision={0}
            size="small"
            aria-label="Total Business seats"
            value={seats}
            onChange={(value) => setNewSeats(value === null ? null : Number(value))}
          />
        </div>
        {overBooked > 0 && (
          <Alert
            type="warning"
            showIcon
            message={`${current.seatsUsed} seats are in use. Deactivate ${overBooked} WhatsApp user${overBooked === 1 ? '' : 's'} before the next billing period. Until enough seats are free, you cannot add or activate users. No user or data is deleted.`}
          />
        )}
        <Button
          block
          onClick={() => changeSeats(seats)}
          loading={pendingAction === 'seats'}
          disabled={!!pendingAction || seats === current.seatLimit}
        >
          {seats < current.seatLimit ? 'Reduce seats from the next period' : 'Add seats'}
        </Button>
      </Space>
    );
  };

  const renderPlanAction = (planCode: string) => {
    if (readOnly) return null;
    if (planCode === currentPlanCode) {
      return (
        <Space direction="vertical" size="small" style={{ width: '100%' }}>
          {planCode === 'business' && manageViaPortal && subscription && renderSeatChange(subscription)}
          <Button block disabled icon={<CheckOutlined />}>Current plan</Button>
        </Space>
      );
    }
    if (planCode === 'free') {
      return manageViaPortal ? (
        <Button block onClick={openPortal} loading={pendingAction === 'portal'} disabled={!!pendingAction}>
          Downgrade in billing portal
        </Button>
      ) : null;
    }
    if (manageViaPortal && !(canUpgrade && planCode === 'business')) {
      return (
        <Button block onClick={openPortal} loading={pendingAction === 'portal'} disabled={!!pendingAction}>
          Change plan in billing portal
        </Button>
      );
    }
    return (
      <Space direction="vertical" size="small" style={{ width: '100%' }}>
        {planCode === 'business' && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              padding: '8px 10px',
              borderRadius: 'var(--portal-radius-sm)',
              background: 'var(--portal-canvas-soft)',
              border: '1px solid var(--portal-border)',
            }}
          >
            <div>
              <Text strong style={{ fontSize: 13 }}>Extra seats</Text>
              <div className="portal-tabular-nums" style={{ fontSize: 12, color: 'var(--portal-muted)' }}>
                {BUSINESS_SEATS + businessExtraSeats} seats, {formatBusinessPrice(BUSINESS_SEATS + businessExtraSeats, billingInterval)}
              </div>
            </div>
            <InputNumber
              min={0}
              max={MAX_BUSINESS_SEATS - BUSINESS_SEATS}
              precision={0}
              size="small"
              aria-label="Business extra seats"
              value={businessExtraSeats}
              onChange={(value) => setBusinessExtraSeats(Math.max(0, Math.floor(Number(value) || 0)))}
            />
          </div>
        )}
        {paidPro && (
          <Text type="secondary" style={{ fontSize: 12 }}>
            {intl.formatMessage({ id: yearlyPro ? 'billing.upgrade.yearly' : billingInterval === 'year' ? 'billing.upgrade.newYear' : 'billing.upgrade.difference' })}
          </Text>
        )}
        <Button
          block
          type="primary"
          onClick={() => startCheckout(planCode as PaidPlanCode)}
          loading={pendingAction === `checkout:${planCode}`}
          disabled={!!pendingAction}
        >
          Upgrade to {findPlan(planCode)?.name}
        </Button>
      </Space>
    );
  };

  return (
    <div className="portal-responsive-page">
      <PageHeader
        eyebrow={isSuperAdmin ? 'Platform Control' : 'Workspace'}
        title="Billing"
        description={isSuperAdmin ? 'Inspect tenant plans, seat quotas, AI credits, and storage limits.' : 'Your plan, usage, and invoices.'}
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
            message={intl.formatMessage({ id: 'billing.submitted' })}
            description={intl.formatMessage({ id: 'billing.submitted.text' })}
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
        {(subscription?.hasOpenInvoice || subscription?.status === 'unpaid') && (
          <Alert
            type="warning"
            showIcon
            message={intl.formatMessage({ id: 'billing.openInvoice' })}
            action={!readOnly && (
              <Button size="small" onClick={openPortal} loading={pendingAction === 'portal'} disabled={!!pendingAction}>
                {intl.formatMessage({ id: 'billing.openInvoice.pay' })}
              </Button>
            )}
          />
        )}
        {offerRequestedPlan && requestedPlanEntry && (
          <Alert
            type="info"
            showIcon
            closable
            onClose={() => clearParams('plan', 'interval')}
            message={`You picked ${requestedPlanEntry.name} (${requestedInterval === 'year' ? 'yearly' : 'monthly'})`}
            description="Your workspace is ready. Continue to secure checkout to activate the plan."
            action={
              <Button
                type="primary"
                onClick={() => startCheckout(requestedPlanEntry.code as PaidPlanCode, requestedInterval)}
                loading={pendingAction === `checkout:${requestedPlanEntry.code}`}
                disabled={!!pendingAction}
              >
                Continue to checkout
              </Button>
            }
          />
        )}
        {readOnly && (
          <Alert type="info" showIcon message={isSuperAdmin
            ? "Read-only view. Plans are purchased by each workspace's own admins."
            : 'Your role cannot change the plan. Please contact your administrator.'} />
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
              <Col xs={24} sm={12} lg={6}>
                <Text type="secondary">Current plan</Text>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                  <Title level={3} style={{ margin: 0 }}>{subscription.planName || findPlan(currentPlanCode)?.name}</Title>
                  <Tag color={planTagColor[currentPlanCode]}>{findPlan(currentPlanCode)?.name || currentPlanCode}</Tag>
                  {status && <Tag color={status.color}>{status.label}</Tag>}
                </div>
                <Space direction="vertical" size={2} style={{ marginTop: 8 }}>
                  {daysLeft !== null && (
                    <Text strong className="portal-tabular-nums">
                      {daysLeft === 0 ? 'Trial ends today' : `${daysLeft} day${daysLeft === 1 ? '' : 's'} left in trial`}
                      {formatDate(subscription.trialEndsAt) && ` (ends ${formatDate(subscription.trialEndsAt)})`}
                    </Text>
                  )}
                  {subscription.billingInterval && subscription.planCode !== 'free' && (
                    <Text type="secondary">Billed {subscription.billingInterval === 'year' ? 'yearly' : 'monthly'}</Text>
                  )}
                  {!['unpaid', 'canceled'].includes(subscription.status) && Date.parse(subscription.currentPeriodEnd || '') > Date.now() && (
                    <Text type="secondary" className="portal-tabular-nums">
                      {subscription.cancelAtPeriodEnd ? 'Cancels on ' : 'Renews on '}
                      {formatDate(subscription.currentPeriodEnd)}
                    </Text>
                  )}
                </Space>
              </Col>
              <Col xs={24} sm={12} lg={6}>
                <Text type="secondary">WhatsApp seats</Text>
                <Title level={3} className="portal-tabular-nums" style={{ margin: '8px 0 4px' }}>
                  {subscription.seatsUsed} / {subscription.seatLimit}
                </Title>
                <Progress
                  percent={percent(subscription.seatsUsed, subscription.seatLimit)}
                  status={subscription.seatsUsed > subscription.seatLimit ? 'exception' : 'normal'}
                  showInfo={false}
                />
              </Col>
              <Col xs={24} sm={12} lg={6}>
                <Text type="secondary">AI credits this month</Text>
                <Title level={3} className="portal-tabular-nums" style={{ margin: '8px 0 4px' }}>
                  {subscription.aiCreditsUsed.toLocaleString()} / {subscription.aiCreditsLimit.toLocaleString()}
                </Title>
                <Progress
                  percent={percent(subscription.aiCreditsUsed, subscription.aiCreditsLimit)}
                  status={subscription.aiCreditsRemaining <= 0 ? 'exception' : 'normal'}
                  showInfo={false}
                />
                <Text type="secondary" className="portal-tabular-nums">
                  {subscription.aiCreditsRemaining.toLocaleString()} credits remaining
                </Text>
              </Col>
              <Col xs={24} sm={12} lg={6}>
                <Text type="secondary">Cloud storage</Text>
                <Title level={3} className="portal-tabular-nums" style={{ margin: '8px 0 4px' }}>
                  {storageUsedMb !== null
                    ? `${formatStorageMb(storageUsedMb)} / ${formatStorageMb(storageLimitMb)}`
                    : formatStorageMb(storageLimitMb)}
                </Title>
                <Progress
                  percent={storageUsedMb !== null ? percent(storageUsedMb, storageLimitMb) : 0}
                  status={storageUsedMb !== null && storageLimitMb > 0 && storageUsedMb >= storageLimitMb ? 'exception' : 'normal'}
                  showInfo={false}
                />
                <Text type="secondary" className="portal-tabular-nums">
                  {storageUsedMb !== null
                    ? `${percent(storageUsedMb, storageLimitMb)}% of ${formatStorageMb(storageLimitMb)} used`
                    : `Quota limit: ${formatStorageMb(storageLimitMb)}`}
                </Text>
              </Col>
            </Row>
          </Card>
        ) : !loadError ? (
          <EmptyState
            title={isSuperAdmin ? 'Select a tenant to inspect billing' : 'No subscription details available'}
            description={isSuperAdmin
              ? 'Choose a tenant from the selector above to inspect its plan, seat quota, AI credits, and storage limit.'
              : 'We could not find an active subscription snapshot for this workspace.'}
            actionLabel={!isSuperAdmin ? 'Refresh' : undefined}
            onAction={!isSuperAdmin ? loadSubscription : undefined}
          />
        ) : null}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <Title level={4} style={{ margin: 0 }}>Plans</Title>
          <Segmented<BillingInterval>
            value={billingInterval}
            onChange={setPickedInterval}
            options={[
              { label: 'Monthly', value: 'month', disabled: yearlyPro },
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
                  style={{ height: '100%', borderColor: isCurrent || isRequested ? 'var(--portal-primary)' : undefined }}
                  styles={{ body: { display: 'flex', flexDirection: 'column', gap: 12, height: '100%' } }}
                >
                  <Space align="center" wrap>
                    <Title level={4} style={{ margin: 0 }}>{plan.name}</Title>
                    {isCurrent && <Tag color="purple">Current</Tag>}
                  </Space>
                  <Text type="secondary">{plan.tagline}</Text>
                  <div>
                    <span className="portal-tabular-nums" style={{ fontSize: 32, fontWeight: 600 }}>{price.amount}</span>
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
