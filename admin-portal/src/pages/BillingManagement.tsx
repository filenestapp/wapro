import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, InputNumber, Progress, Segmented, Skeleton } from 'antd';
import { CheckOutlined, CreditCardOutlined } from '@ant-design/icons';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import apiService, { type BillingInterval, type PaidPlanCode, type SubscriptionSnapshot } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useErrorText } from '../i18n/errorText';
import { useFormat, useT } from '../i18n/useT';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import EmptyState from '../components/portal/EmptyState';
import RefreshButton from '../components/portal/RefreshButton';
import StatusBadge from '../components/portal/StatusBadge';
import TenantSelect from '../components/portal/TenantSelect';
import SeatCount from '../components/SeatCount';
import {
  BUSINESS_SEATS,
  EXTRA_SEAT_AMOUNTS,
  EXTRA_SEAT_PRICE,
  MAX_BUSINESS_SEATS,
  businessPrice,
  canCheckout,
  findPlan,
  isPaidPlanCode,
  openSeatChange,
  paidUntil,
  parseBillingInterval,
  paymentNotice,
  planCatalog,
  planChange,
  planFacts,
  planPrice,
  proBlocked,
  refusalText,
  seatsBlocked,
  seatsToBuy,
  seenSubscription,
  statusBadge,
  storageSize,
  storageUsage,
  withoutEndedBusiness,
  type BillingText,
  type PlanCatalogEntry,
  type SeenSubscription,
} from '../config/billingPlans';

const percent = (used: number, limit: number) => (limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0);

interface BillingManagementProps {
  // Called with each plan read here, so the menu follows an upgrade.
  onSubscription?: (subscription: SubscriptionSnapshot) => void;
}

const BillingManagement: React.FC<BillingManagementProps> = ({ onSubscription }) => {
  const { isSuperAdmin, hasPermission } = useAuth();
  const t = useT();
  const format = useFormat();
  const errorText = useErrorText();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [subscription, setSubscription] = useState<SubscriptionSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ cause: unknown } | null>(null);
  const [actionError, setActionError] = useState<{ cause: unknown; text?: string } | null>(null);
  const [seatsRefused, setSeatsRefused] = useState<unknown>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  // Until the customer picks one, the prices show the interval of the link or of the current plan.
  const [pickedInterval, setPickedInterval] = useState<BillingInterval | null>(() => {
    const requested = searchParams.get('interval');
    return requested ? parseBillingInterval(requested) : null;
  });
  // Null: the customer has emptied the input to type another number.
  const [checkoutSeats, setCheckoutSeats] = useState<number | null>(BUSINESS_SEATS);
  const [newSeats, setNewSeats] = useState<number | null>();
  const [tenantId, setTenantId] = useState<string | null>(null);
  const latestLoad = useRef(0);

  const checkoutState = searchParams.get('checkout');
  const requestedPlanCode = searchParams.get('plan');
  const requestedInterval = parseBillingInterval(searchParams.get('interval'));
  const requestedPlan = isPaidPlanCode(requestedPlanCode) ? findPlan(requestedPlanCode) : undefined;
  // Platform admins can look at the plan of any workspace but cannot buy for it.
  const readOnly = isSuperAdmin || !hasPermission('billing:manage');

  const loadSubscription = useCallback(async () => {
    const current = ++latestLoad.current;
    setLoadError(null);
    // The input appears again after each load. Only a refusal moves the focus there.
    setSeatsRefused(null);
    if (isSuperAdmin && !tenantId) {
      setSubscription(null);
      setLoading(false);
      return null;
    }
    setLoading(true);
    try {
      const snapshot = await apiService.getBillingSubscription(isSuperAdmin ? Number(tenantId) : undefined);
      if (current !== latestLoad.current) return null;
      setSubscription(withoutEndedBusiness(snapshot));
      onSubscription?.(snapshot);
      return withoutEndedBusiness(snapshot);
    } catch (error) {
      if (current !== latestLoad.current) return null;
      setSubscription(null);
      setLoadError({ cause: error });
      return null;
    } finally {
      if (current === latestLoad.current) setLoading(false);
    }
  }, [isSuperAdmin, onSubscription, tenantId]);

  useEffect(() => {
    loadSubscription();
    return () => { latestLoad.current += 1; };
  }, [loadSubscription]);

  // The total was chosen for another number of seats: 6 was more than 5 but is fewer than 8.
  useEffect(() => { setNewSeats(undefined); }, [subscription?.seatLimit]);

  // Back from the Stripe page: the browser may restore this page as it was before the payment.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setPendingAction(null);
      setNewSeats(undefined);
      loadSubscription();
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, [loadSubscription]);

  const clearParams = (...keys: string[]) => {
    const next = new URLSearchParams(searchParams);
    keys.forEach(key => next.delete(key));
    setSearchParams(next, { replace: true });
  };

  const billingUrl = (query = '') => `${window.location.origin}/billing${query}`;

  // Every payment step continues on a page of Stripe.
  const goToStripe = async (action: string, request: () => Promise<string>) => {
    setActionError(null);
    setPendingAction(action);
    try {
      window.location.assign(await request());
    } catch (error) {
      setActionError({ cause: error });
      setPendingAction(null);
    }
  };

  const { portal: manageViaPortal, upgrade: canUpgrade } = planChange(subscription);
  // Stripe shows a paid Pro customer the price difference and changes the same subscription.
  const paidPro = canUpgrade && subscription?.status === 'active';
  const yearlyPro = paidPro && subscription.billingInterval === 'year';
  // Stripe keeps a yearly Pro plan on yearly billing.
  const interval = yearlyPro ? 'year' : pickedInterval ?? parseBillingInterval(subscription?.billingInterval);

  const startCheckout = (planCode: PaidPlanCode, per: BillingInterval = interval) => goToStripe(`checkout:${planCode}`, async () => (
    await apiService.createBillingCheckoutSession({
      planCode,
      interval: per,
      quantity: planCode === 'business' ? seatsToBuy(checkoutSeats) : 1,
      successUrl: billingUrl('?checkout=success'),
      cancelUrl: billingUrl('?checkout=canceled'),
    })
  ).checkoutUrl);

  const openPortal = () => goToStripe('portal', async () => (await apiService.createBillingPortalSession(billingUrl())).portalUrl);

  const changeSeats = async (seats: number, seen: SeenSubscription) => {
    setActionError(null);
    setPendingAction('seats');
    const result = await openSeatChange(seen, () => apiService.createBillingSeatChange(seats, seen, billingUrl()), loadSubscription);
    if ('url' in result) {
      window.location.assign(result.url);
      return;
    }
    if (result.startOver) setNewSeats(undefined);
    setActionError(result);
    setSeatsRefused(result);
    setPendingAction(null);
  };

  const currentPlanCode = subscription?.effectivePlanCode || subscription?.planCode || 'free';
  const seatsBlock = subscription && seatsBlocked(subscription);
  const renewalCanceled = seatsBlock === 'billing.error.renewalCanceled';
  // The notice about a missing payment and the plans below say how to go on in the other cases.
  const showSeats = !readOnly && !!subscription && (!seatsBlock || renewalCanceled);

  const price = (amount: number, per: BillingInterval) =>
    t(per === 'year' ? 'billing.price.year' : 'billing.price.month', { price: `$${format.number(amount)}` });

  const extraSeatAmounts = {
    credits: format.number(EXTRA_SEAT_AMOUNTS.aiCreditsMonthly),
    storage: storageSize(EXTRA_SEAT_AMOUNTS.storageMb, format.number),
  };

  const factText = ({ id, date, days }: BillingText) => t(id, { days: days ?? 0, date: date ? format.date(date) : '' });

  const renderSubscription = (current: SubscriptionSnapshot) => {
    const badge = statusBadge(current.status);
    const usage = [
      {
        key: 'seats',
        label: t('dashboard.usage.seats'),
        text: `${format.number(current.seatsUsed)} / ${format.number(current.seatLimit)}`,
        percent: percent(current.seatsUsed, current.seatLimit),
        full: current.seatsUsed > current.seatLimit,
      },
      {
        key: 'ai',
        label: t('dashboard.usage.ai'),
        text: `${format.number(current.aiCreditsUsed)} / ${format.number(current.aiCreditsLimit)}`,
        percent: percent(current.aiCreditsUsed, current.aiCreditsLimit),
        full: current.aiCreditsRemaining <= 0,
      },
      {
        key: 'storage',
        label: t('billing.storage'),
        ...storageUsage(current, format.number),
      },
    ];
    return (
      <section className="portal-card portal-dashboard-panel portal-billing-summary">
        <div className="portal-billing-summary__plan">
          <h2>{t('billing.currentPlan')}</h2>
          <span className="portal-billing-summary__name">
            {findPlan(currentPlanCode)?.name || current.planName || currentPlanCode}
            {badge && <StatusBadge label={badge.id ? t(badge.id) : current.status} tone={badge.tone} />}
          </span>
          {planFacts(current).map(fact => <span key={fact.id} className="portal-record__meta">{factText(fact)}</span>)}
        </div>
        <div className="portal-usage">
          {usage.map(item => (
            <div key={item.key}>
              <div className="portal-usage__line"><span>{item.label}</span><span>{item.text}</span></div>
              <Progress
                percent={item.percent}
                showInfo={false}
                status={item.full ? 'exception' : 'normal'}
                aria-label={item.label}
              />
            </div>
          ))}
        </div>
      </section>
    );
  };

  const refusal = actionError && (actionError.text || refusalText(actionError.cause));

  const renderSeatChange = (current: SubscriptionSnapshot) => (
    <section className="portal-card portal-dashboard-panel">
      <h2>{t('billing.seats.title')}</h2>
      {renewalCanceled ? (
        <>
          {refusal !== seatsBlock && <p className="portal-record__meta">{t(seatsBlock)}</p>}
          {/* The event of a resumed renewal can be late. The server then reads the plan from Stripe. It refuses the same number of seats, so no Stripe page opens. */}
          <Button
            onClick={() => changeSeats(current.seatLimit, seenSubscription(current, paidUntil(current)))}
            loading={pendingAction === 'seats'}
            disabled={!!pendingAction}
          >
            {t('billing.seats.checkRenewal')}
          </Button>
        </>
      ) : (
        <SeatCount
          subscription={current}
          input={newSeats}
          onInput={setNewSeats}
          loading={pendingAction === 'seats'}
          disabled={!!pendingAction}
          refused={seatsRefused}
          onConfirm={changeSeats}
        />
      )}
    </section>
  );

  const renderPlanAction = (plan: PlanCatalogEntry) => {
    if (!subscription || readOnly) return null;
    if (plan.code === currentPlanCode) {
      return <Button block disabled icon={<CheckOutlined />}>{t('billing.currentPlan')}</Button>;
    }
    const blocked = plan.code === 'pro' ? proBlocked(subscription) : [];
    if (blocked.length > 0) {
      return (
        <>
          <p id="billing-pro-later" className="portal-record__meta">{blocked.map(factText).join(' ')}</p>
          <Button block disabled aria-describedby="billing-pro-later">{t('billing.notNow')}</Button>
        </>
      );
    }
    if (manageViaPortal && !(canUpgrade && plan.code === 'business')) {
      return (
        <Button block onClick={openPortal} loading={pendingAction === 'portal'} disabled={!!pendingAction}>
          {t(plan.code === 'free' ? 'billing.downgrade' : 'billing.changePlan')}
        </Button>
      );
    }
    const { code } = plan;
    if (!isPaidPlanCode(code)) return null;
    return (
      <>
        {code === 'business' && (
          <div className="portal-billing-seats">
            <span>{t('billing.seats.total')}</span>
            <InputNumber
              min={BUSINESS_SEATS}
              max={MAX_BUSINESS_SEATS}
              precision={0}
              aria-label={t('billing.seats.total')}
              value={checkoutSeats}
              onChange={setCheckoutSeats}
            />
            <strong>{price(businessPrice(seatsToBuy(checkoutSeats), interval), interval)}</strong>
          </div>
        )}
        {paidPro && (
          <p className="portal-record__meta">
            {t(yearlyPro ? 'billing.upgrade.yearly' : interval === 'year' ? 'billing.upgrade.newYear' : 'billing.upgrade.difference')}
          </p>
        )}
        <Button
          block
          type="primary"
          onClick={() => startCheckout(code)}
          loading={pendingAction === `checkout:${code}`}
          disabled={!!pendingAction || !canCheckout(code, checkoutSeats)}
        >
          {t('billing.upgrade', { plan: plan.name })}
        </Button>
      </>
    );
  };

  const renderPlan = (plan: PlanCatalogEntry) => {
    const isCurrent = !!subscription && plan.code === currentPlanCode;
    return (
      <section
        key={plan.code}
        className={`portal-card portal-billing-plan${isCurrent || plan === requestedPlan ? ' portal-billing-plan--chosen' : ''}`}
      >
        <h3>{plan.name} {isCurrent && <StatusBadge label={t('billing.current')} tone="info" />}</h3>
        <p className="portal-record__meta">{t(`billing.plan.${plan.code}`)}</p>
        <p className="portal-billing-plan__price">{price(planPrice(plan, interval), interval)}</p>
        <ul>
          <li>{t('billing.plan.seats', { count: plan.seats })}</li>
          {plan.code === 'business' && <li>{t('billing.plan.extraSeat', { price: price(EXTRA_SEAT_PRICE[interval], interval), ...extraSeatAmounts })}</li>}
          <li>{t('billing.plan.credits', { count: format.number(plan.aiCreditsMonthly) })}</li>
          <li>{t('billing.plan.storage', { size: storageSize(plan.storageMb, format.number) })}</li>
          {plan.highlights.map(item => <li key={item}>{t(item)}</li>)}
        </ul>
        {renderPlanAction(plan)}
      </section>
    );
  };

  const showRequested = !readOnly && !!subscription && !!requestedPlan && !checkoutState
    && currentPlanCode !== requestedPlan.code && !manageViaPortal
    && !(requestedPlan.code === 'pro' && proBlocked(subscription).length > 0);

  // Sign-up with Business goes straight on to the payment. The request is router state, not part
  // of the URL, and is dropped at once, so a link or a return from Stripe cannot repeat it.
  const checkoutRequested = !!(location.state as { startCheckout?: boolean } | null)?.startCheckout;
  useEffect(() => {
    if (!subscription || !checkoutRequested) return;
    navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
    if (showRequested) startCheckout(requestedPlan.code as PaidPlanCode, requestedInterval);
  }, [subscription, checkoutRequested]);

  const notice = subscription && paymentNotice(subscription, !readOnly);
  const loadErrorText = loadError && errorText(loadError.cause, 'billing.loadFailed');
  const actionErrorText = actionError && (refusal ? t(refusal) : errorText(actionError.cause, 'billing.actionFailed'));

  return (
    <div className="portal-responsive-page">
      <PageHeader
        title={t('nav.billing')}
        description={t(isSuperAdmin ? 'billing.help.platform' : 'billing.help')}
        actions={!isSuperAdmin && (
          <>
            {!readOnly && subscription?.hasStripeCustomer && (
              <Button icon={<CreditCardOutlined />} onClick={openPortal} loading={pendingAction === 'portal'} disabled={!!pendingAction}>
                {t('billing.manage')}
              </Button>
            )}
            <RefreshButton onClick={loadSubscription} loading={loading} />
          </>
        )}
      />
      {isSuperAdmin && (
        <FilterToolbar
          controls={hasPermission('tenants:list') && (
            <TenantSelect value={tenantId} onChange={value => setTenantId(value)} placeholder={t('common.chooseWorkspace')} />
          )}
          actions={<RefreshButton onClick={loadSubscription} loading={loading} />}
        />
      )}

      <div className="portal-stack">
        {checkoutState === 'success' && (
          <Alert
            type="success"
            showIcon
            closable
            onClose={() => clearParams('checkout')}
            message={t('billing.submitted')}
            description={t('billing.submitted.text')}
          />
        )}
        {checkoutState === 'canceled' && (
          <Alert
            type="warning"
            showIcon
            closable
            onClose={() => clearParams('checkout')}
            message={t('billing.checkout.canceled')}
            description={t('billing.checkout.canceled.help')}
          />
        )}
        {notice && (
          <Alert
            type="warning"
            showIcon
            message={factText(notice.title)}
            description={notice.details.length > 0 && notice.details.map(text => <div key={text.id}>{factText(text)}</div>)}
            action={notice.action && (
              <Button size="small" onClick={openPortal} loading={pendingAction === 'portal'} disabled={!!pendingAction}>
                {t(notice.action)}
              </Button>
            )}
          />
        )}
        {showRequested && (
          <Alert
            type="info"
            showIcon
            closable
            onClose={() => clearParams('plan', 'interval')}
            message={t(requestedInterval === 'year' ? 'billing.requested.year' : 'billing.requested.month', { plan: requestedPlan.name })}
            description={t('billing.requested.help')}
            action={(
              <Button
                type="primary"
                onClick={() => startCheckout(requestedPlan.code as PaidPlanCode, requestedInterval)}
                loading={pendingAction === `checkout:${requestedPlan.code}`}
                disabled={!!pendingAction || !canCheckout(requestedPlan.code, checkoutSeats)}
              >
                {t('billing.requested.continue')}
              </Button>
            )}
          />
        )}
        {readOnly && <Alert type="info" showIcon message={t(isSuperAdmin ? 'billing.readOnly.platform' : 'billing.readOnly.role')} />}
        {loadErrorText && (
          <Alert
            type="error"
            showIcon
            message={t('billing.loadFailed')}
            description={loadErrorText === t('billing.loadFailed') ? undefined : loadErrorText}
            action={<Button size="small" onClick={loadSubscription}>{t('common.retry')}</Button>}
          />
        )}
        {actionErrorText && <Alert type="error" showIcon closable onClose={() => setActionError(null)} message={actionErrorText} />}

        {loading && <div className="portal-card portal-dashboard-panel"><Skeleton active paragraph={{ rows: 4 }} /></div>}
        {!loading && subscription && renderSubscription(subscription)}
        {!loading && subscription && showSeats && renderSeatChange(subscription)}
        {!loading && !subscription && loadError === null && (
          <EmptyState
            title={t(isSuperAdmin ? 'common.chooseWorkspace' : 'billing.none')}
            description={t(isSuperAdmin ? 'billing.choose.help' : 'billing.none.help')}
          />
        )}

        <div className="portal-billing-plans__header">
          <h2>{t('billing.plans')}</h2>
          <Segmented<BillingInterval>
            value={interval}
            onChange={setPickedInterval}
            options={[
              { label: t('billing.monthly'), value: 'month', disabled: yearlyPro },
              { label: t('billing.yearly'), value: 'year' },
            ]}
          />
        </div>
        <div className="portal-billing-plans">{planCatalog.map(renderPlan)}</div>
      </div>
    </div>
  );
};

export default BillingManagement;
