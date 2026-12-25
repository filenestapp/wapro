import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, App, Button, Form, Input, Modal, Progress, Select } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { UsergroupAddOutlined } from '@ant-design/icons';
import apiService, { ApiError, type Seat, type SeatInvitation, type SeatList, type SubscriptionSnapshot } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useLocale } from '../contexts/LocaleContext';
import { useFormat, useT } from '../i18n/useT';
import { BUSINESS_SEATS, canChangeSeats, missingPayment, openSeatChange, withoutEndedBusiness, type SeenSubscription } from '../config/billingPlans';
import { useErrorText } from '../i18n/errorText';
import { trimEmail } from '../utils/email';
import { daysLeft, seatNumber, seatState, waitParts } from '../utils/seats';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import DataTableFrame from '../components/portal/DataTableFrame';
import EmptyState from '../components/portal/EmptyState';
import RefreshButton from '../components/portal/RefreshButton';
import RowActions from '../components/portal/RowActions';
import StatusBadge from '../components/portal/StatusBadge';
import TenantSelect from '../components/portal/TenantSelect';
import SeatCount from '../components/SeatCount';

interface Role {
  id: number;
  name: string;
  isDefault: boolean;
}

interface InviteForm {
  email: string;
  whatsappRoleId: number;
  locale: string;
}

type Row = { key: string; seat: Seat; invitation?: undefined } | { key: string; seat?: undefined; invitation: SeatInvitation };

// A select has no value for null.
const NO_ROLE = 0;

const errorTexts: Record<string, string> = {
  SEAT_LIMIT_REACHED: 'seats.error.SEAT_LIMIT_REACHED',
  UPGRADE_REQUIRED: 'seats.error.UPGRADE_REQUIRED',
  INVITATION_EXISTS: 'seats.error.INVITATION_EXISTS',
  EMAIL_CODE_UNAVAILABLE: 'seats.error.EMAIL_CODE_UNAVAILABLE',
  EMAIL_IN_USE: 'auth.error.EMAIL_IN_USE',
  INVALID_EMAIL: 'auth.error.INVALID_EMAIL',
  EMAIL_TOO_LONG: 'auth.error.EMAIL_TOO_LONG',
};

const nameOf = (seat: Seat) => seat.displayName || seat.email || seatNumber(seat) || `#${seat.id}`;

const SeatManagement: React.FC = () => {
  const navigate = useNavigate();
  const { message } = App.useApp();
  const { hasPermission, isSuperAdmin, tenantScopeId } = useAuth();
  const { locale } = useLocale();
  const t = useT();
  const format = useFormat();
  const canManage = hasPermission('seats:manage');
  const canListRoles = hasPermission('whatsapp_roles:list');
  const canChangeSeatCount = !isSuperAdmin && hasPermission('billing:manage');
  const [chosenTenant, setChosenTenant] = useState<string | null>(null);
  const tenantId = isSuperAdmin ? Number(chosenTenant) || undefined : tenantScopeId;
  // Only a platform admin names the workspace.
  const requestTenant = isSuperAdmin ? tenantId : undefined;
  const [list, setList] = useState<SeatList | null>(null);
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [rolesFailed, setRolesFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  // null: closed, 'new': another member, otherwise the seat that is handed over.
  const [inviting, setInviting] = useState<Seat | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  // The plan while the dialog to change the number of seats is open.
  const [plan, setPlan] = useState<SubscriptionSnapshot | null>(null);
  const [newSeats, setNewSeats] = useState<number | null>();
  const [countStep, setCountStep] = useState<'open' | 'stripe' | null>(null);
  const [countError, setCountError] = useState<string | null>(null);
  const billingErrorText = useErrorText();
  const [form] = Form.useForm<InviteForm>();
  // State is one render late: a second click must not send twice.
  const busyRef = useRef(false);
  const latestLoad = useRef(0);
  const latestRoles = useRef(0);

  const load = useCallback(async () => {
    const current = ++latestLoad.current;
    if (!tenantId) return;
    setLoading(true);
    try {
      const next = await apiService.getSeats(requestTenant);
      if (current !== latestLoad.current) return;
      setList(next);
      setFailed(false);
    } catch {
      if (current === latestLoad.current) setFailed(true);
    } finally {
      if (current === latestLoad.current) setLoading(false);
    }
  }, [requestTenant, tenantId]);
  // A change can end after another workspace was chosen: read the list of that one.
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    setList(null);
    setFailed(false);
    load();
    return () => { latestLoad.current += 1; };
  }, [load]);

  // Roles that were read before stay in use when reading them again fails.
  const loadRoles = useCallback(async () => {
    const current = ++latestRoles.current;
    if (!tenantId || !canListRoles) return;
    try {
      const response = await apiService.getWhatsAppRoles(tenantId);
      if (current !== latestRoles.current) return;
      setRoles(response.roles || []);
      setRolesFailed(false);
    } catch {
      if (current === latestRoles.current) setRolesFailed(true);
    }
  }, [canListRoles, tenantId]);

  useEffect(() => {
    setRoles(null);
    setRolesFailed(false);
    loadRoles();
    return () => { latestRoles.current += 1; };
  }, [loadRoles]);

  const refresh = () => {
    load();
    loadRoles();
  };

  const loadRolesRef = useRef(loadRoles);
  loadRolesRef.current = loadRoles;

  const errorText = (error: unknown): string => {
    if (!(error instanceof ApiError)) return t('seats.failed');
    if (error.code === 'RESEND_COOLDOWN') {
      const { unit, count } = waitParts(Number(error.data?.retryAfterSeconds));
      return t('seats.error.RESEND_COOLDOWN', { time: t(`seats.${unit}`, { count }) });
    }
    if (errorTexts[error.code]) return t(errorTexts[error.code]);
    return t(error.status === 409 || error.status === 404 ? 'seats.error.changed' : 'seats.failed');
  };

  // Runs one change, then reads the list again: seats in use and other rows can change too.
  const change = async (work: () => Promise<unknown>, done: string): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    try {
      await work();
      message.success(done);
      return true;
    } catch (error) {
      message.error(errorText(error));
      // The role may have been deleted meanwhile.
      loadRolesRef.current();
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
      loadRef.current();
    }
  };

  // Back from the Stripe page: the browser may restore this page as it was before the payment.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setCountStep(null);
      setPlan(null);
      load();
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, [load]);

  const readPlan = async () => withoutEndedBusiness(await apiService.getBillingSubscription());

  const openSeatCount = async () => {
    setCountStep('open');
    setCountError(null);
    setNewSeats(undefined);
    try {
      const latest = await readPlan();
      if (canChangeSeats(latest)) setPlan(latest);
      // The billing page says what is missing and how to pay it, and sells a new plan when Business is over.
      else if (missingPayment(latest) || latest.effectivePlanCode !== 'business') navigate('/billing');
      else message.info(t('seats.adjust.unavailable'));
    } catch (error) {
      message.error(billingErrorText(error, 'billing.loadFailed'));
    } finally {
      setCountStep(null);
    }
  };

  const changeSeatCount = async (seats: number, seen: SeenSubscription) => {
    setCountStep('stripe');
    setCountError(null);
    const reread = async () => {
      load();
      const latest = await readPlan();
      setPlan(latest);
      return latest;
    };
    const result = await openSeatChange(seen, () => apiService.createBillingSeatChange(seats, seen, `${window.location.origin}/seats`), reread);
    if ('url' in result) {
      window.location.assign(result.url);
      return;
    }
    if (result.startOver) setNewSeats(undefined);
    if (result.ended) {
      setCountStep(null);
      setPlan(null);
      message.info(t(result.text!));
      navigate('/billing');
      return;
    }
    setCountError(result.text ? t(result.text) : billingErrorText(result.cause, 'billing.actionFailed'));
    setCountStep(null);
  };

  // Without the roles an invitation would go out with "no role" instead of the default one.
  const rolesMissing = canListRoles && !roles;
  const defaultRole = roles?.find(role => role.isDefault)?.id ?? NO_ROLE;

  const openInvite = (seat: Seat | 'new') => {
    form.resetFields();
    form.setFieldsValue({
      whatsappRoleId: seat === 'new' ? defaultRole : seat.whatsappRoleId ?? NO_ROLE,
      locale: locale.startsWith('zh') ? 'zh' : 'en',
    });
    setInviting(seat);
  };

  const sendInvitation = async (values: InviteForm) => {
    if (!inviting || rolesMissing) return;
    const { whatsappRoleId, ...rest } = values;
    // Who may not see the roles did not choose one: the server takes the default or keeps the role.
    const data = roles ? { ...rest, whatsappRoleId: whatsappRoleId || null } : rest;
    const sent = await change(
      () => (inviting === 'new' ? apiService.inviteToSeat(data, requestTenant) : apiService.handOverSeat(inviting.id, data)),
      t('seats.invited', { email: values.email }),
    );
    if (sent) setInviting(null);
  };

  const roleName = (id: number | null) => {
    if (!id) return t('seats.role.none');
    return roles?.find(role => role.id === id)?.name || `#${id}`;
  };

  const roleOptions = [
    { value: NO_ROLE, label: t('seats.role.none') },
    ...(roles || []).map(role => ({
      value: role.id,
      label: role.isDefault ? t('seats.role.default', { name: role.name }) : role.name,
    })),
  ];

  const renderMember = ({ seat, invitation }: Row) => {
    if (invitation) {
      const from = list?.seats.find(item => item.id === invitation.seatId);
      return (
        <span className="portal-record__text">
          <span className="portal-record__title">{invitation.email}</span>
          {from && <span className="portal-record__meta">{t('seats.takesOver', { name: nameOf(from) })}</span>}
        </span>
      );
    }
    return (
      <span className="portal-record__text">
        <span className="portal-record__title">{nameOf(seat)}</span>
        {seat.email && seat.email !== nameOf(seat) && <span className="portal-record__meta">{seat.email}</span>}
      </span>
    );
  };

  const renderNumber = ({ seat }: Row) => {
    if (!seat) return '-';
    return seatNumber(seat) || <span className="portal-record__meta">{t('seats.noNumber')}</span>;
  };

  const renderRole = ({ seat, invitation }: Row) => {
    if (invitation) {
      const { whatsappRoleId } = invitation;
      // A deleted role is replaced by the default one when the person joins.
      const deleted = whatsappRoleId && roles && !roles.some(role => role.id === whatsappRoleId);
      return roleName(deleted ? defaultRole : whatsappRoleId);
    }
    if (seat.isOwner) return t('seats.role.owner');
    // The role of an invitation, also an expired one that can be sent again, replaces the one here.
    const invited = list?.invitations.some(item => item.seatId === seat.id);
    if (!canManage || !roles || invited) return roleName(seat.whatsappRoleId);
    return (
      <Select
        size="small"
        style={{ width: 160 }}
        aria-label={t('seats.role.of', { name: nameOf(seat) })}
        value={seat.whatsappRoleId ?? NO_ROLE}
        options={roleOptions}
        disabled={busy}
        onChange={value => change(() => apiService.updateSeat(seat.id, { whatsappRoleId: value || null }), t('seats.role.saved'))}
      />
    );
  };

  const renderStatus = ({ seat, invitation }: Row) => {
    if (invitation) {
      return invitation.expired
        ? <StatusBadge label={t('seats.status.expired')} />
        : <StatusBadge label={t('seats.status.invited', { days: daysLeft(invitation.expiresAt) })} tone="warning" />;
    }
    switch (seatState(seat)) {
      case 'inactive': return <StatusBadge label={t('seats.status.inactive')} />;
      case 'over': return <StatusBadge label={t('seats.status.over')} tone="danger" />;
      case 'waiting': return <StatusBadge label={t('seats.status.waiting')} tone="warning" />;
      default: return <StatusBadge label={t('seats.status.active')} tone="success" />;
    }
  };

  const renderActions = ({ seat, invitation }: Row) => {
    if (!canManage) return null;
    if (invitation) {
      const { id, email } = invitation;
      return (
        <RowActions
          name={email}
          visible={2}
          actions={[
            {
              key: 'resend',
              label: t('seats.resend'),
              disabled: busy,
              confirm: { title: t('seats.resend.title', { name: email }), description: t('seats.resend.help') },
              onClick: () => change(() => apiService.resendSeatInvitation(id, locale, requestTenant), t('seats.invited', { email })),
            },
            {
              key: 'withdraw',
              label: t('seats.withdraw'),
              danger: true,
              disabled: busy,
              confirm: {
                title: t('seats.withdraw.title', { name: email }),
                description: t(invitation.seatId ? 'seats.withdraw.handover' : 'seats.withdraw.help'),
              },
              onClick: () => change(() => apiService.withdrawSeatInvitation(id, requestTenant), t('seats.withdrawn')),
            },
          ]}
        />
      );
    }
    // The seat waits for the invited person. The row of the invitation has the actions.
    const handedOver = list?.invitations.some(item => item.seatId === seat.id && !item.expired);
    if (seat.isOwner || handedOver) return null;
    const name = nameOf(seat);
    return (
      <RowActions
        name={name}
        visible={2}
        actions={[
          Boolean(seat.externalId) && {
            key: 'handover', label: t('seats.handover'), disabled: busy || rolesMissing, onClick: () => openInvite(seat),
          },
          seat.status === 'active' ? {
            key: 'deactivate',
            label: t('seats.deactivate'),
            danger: true,
            disabled: busy,
            confirm: { title: t('seats.deactivate.title', { name }), description: t('seats.deactivate.help', { name }) },
            onClick: () => change(() => apiService.updateSeat(seat.id, { status: 'inactive' }), t('seats.deactivated')),
          } : {
            key: 'activate',
            label: t('seats.activate'),
            disabled: busy,
            onClick: () => change(() => apiService.updateSeat(seat.id, { status: 'active' }), t('seats.activated')),
          },
        ]}
      />
    );
  };

  const renderLastSignIn = ({ seat }: Row) => {
    if (!seat) return '-';
    return seat.lastLoginAt ? format.dateTime(seat.lastLoginAt) : t('seats.never');
  };

  const rows: Row[] = [
    ...(list?.seats || []).map(seat => ({ key: `seat-${seat.id}`, seat })),
    ...(list?.invitations || []).map(invitation => ({ key: `invitation-${invitation.id}`, invitation })),
  ];

  const columns: ColumnsType<Row> = [
    { title: t('seats.member'), key: 'member', render: (_, row) => renderMember(row) },
    { title: t('seats.number'), key: 'number', render: (_, row) => renderNumber(row) },
    { title: t('seats.role'), key: 'role', render: (_, row) => renderRole(row) },
    { title: t('common.status'), key: 'status', render: (_, row) => renderStatus(row) },
    { title: t('seats.lastSignIn'), key: 'lastSignIn', render: (_, row) => renderLastSignIn(row) },
    ...(canManage ? [{
      title: t('common.actions'), key: 'actions', fixed: 'right' as const, width: 170, render: (_: unknown, row: Row) => renderActions(row),
    }] : []),
  ];

  const handingOver = inviting !== null && inviting !== 'new' ? inviting : null;
  // Open invitations use seats too, so the plan can be exceeded without a member over the limit.
  const seatsOver = list?.seats.some(seat => seat.overLimit);
  const extra = list ? list.seatLimit - BUSINESS_SEATS : 0;

  return (
    <div className="portal-responsive-page">
      <PageHeader
        title={t('nav.seats')}
        description={t('seats.help')}
        actions={tenantId ? (
          <>
            <RefreshButton onClick={refresh} loading={loading} />
            {canManage && list && (
              <Button type="primary" icon={<UsergroupAddOutlined />} disabled={rolesMissing} onClick={() => openInvite('new')}>{t('seats.invite')}</Button>
            )}
          </>
        ) : null}
      />
      {isSuperAdmin && (
        <FilterToolbar
          controls={<TenantSelect value={chosenTenant} onChange={setChosenTenant} placeholder={t('common.chooseWorkspace')} />}
        />
      )}
      {failed && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message={t('seats.loadFailed')}
          action={<Button size="small" onClick={load}>{t('common.retry')}</Button>}
        />
      )}
      {rolesFailed && !roles && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message={t(canManage ? 'seats.rolesFailed.manage' : 'seats.rolesFailed')}
          action={<Button size="small" onClick={loadRoles}>{t('common.retry')}</Button>}
        />
      )}
      {!tenantId && <EmptyState title={t('seats.chooseWorkspace')} />}
      {list && (
        <section className="portal-card portal-seat-usage">
          <div className="portal-seat-usage__text">
            <strong>{t('seats.used', { used: list.seatsUsed, limit: list.seatLimit })}</strong>
            <Progress
              percent={Math.min(100, Math.round((list.seatsUsed / Math.max(1, list.seatLimit)) * 100))}
              showInfo={false}
              status={list.seatsUsed > list.seatLimit ? 'exception' : 'normal'}
              aria-label={t('seats.used', { used: list.seatsUsed, limit: list.seatLimit })}
            />
            <span className="portal-record__meta">
              {extra > 0 ? t('seats.used.extra', { included: BUSINESS_SEATS, extra }) : t('seats.used.help')}
            </span>
          </div>
          {canChangeSeatCount && (
            <Button type={list.seatsUsed >= list.seatLimit ? 'primary' : 'default'} onClick={openSeatCount} loading={countStep === 'open'}>
              {t('seats.adjust')}
            </Button>
          )}
        </section>
      )}
      {list && list.seatsUsed > list.seatLimit && (
        <Alert type="warning" showIcon style={{ marginBottom: 16 }} message={t(seatsOver ? 'seats.over' : 'seats.over.invitations')} />
      )}
      {tenantId && !(failed && !list) && (
        <DataTableFrame<Row>
          columns={columns}
          dataSource={rows}
          rowKey="key"
          loading={loading}
          pagination={false}
          emptyTitle={t('seats.empty')}
          mobileCard={row => (
            <>
              <div className="portal-card-row">{renderMember(row)}{renderStatus(row)}</div>
              {row.seat && <div className="portal-card-row"><span>{renderNumber(row)}</span><span className="portal-record__meta">{renderLastSignIn(row)}</span></div>}
              <div className="portal-card-row portal-card-row--wrap"><span>{renderRole(row)}</span>{renderActions(row)}</div>
            </>
          )}
        />
      )}

      <Modal
        title={t('billing.seats.title')}
        open={plan !== null}
        onCancel={() => setPlan(null)}
        footer={null}
        closable={!countStep}
        maskClosable={!countStep}
        keyboard={!countStep}
        destroyOnClose
      >
        {countError && <Alert type="error" showIcon style={{ marginBottom: 16 }} message={countError} />}
        {plan && (
          <SeatCount
            subscription={plan}
            input={newSeats}
            onInput={setNewSeats}
            loading={countStep === 'stripe'}
            disabled={countStep !== null}
            refused={countError}
            onConfirm={changeSeatCount}
          />
        )}
      </Modal>

      <Modal
        title={handingOver ? t('seats.handover.title', { name: nameOf(handingOver) }) : t('seats.invite')}
        open={inviting !== null}
        onCancel={() => setInviting(null)}
        onOk={() => form.submit()}
        okText={t('seats.invite.send')}
        cancelText={t('common.cancel')}
        confirmLoading={busy}
        okButtonProps={{ disabled: rolesMissing }}
        cancelButtonProps={{ disabled: busy }}
        closable={!busy}
        maskClosable={!busy}
        keyboard={!busy}
        forceRender
      >
        <Alert
          type={handingOver ? 'warning' : 'info'}
          showIcon
          style={{ marginBottom: 16 }}
          message={handingOver
            ? t('seats.handover.help', { name: nameOf(handingOver), number: seatNumber(handingOver) })
            : t('seats.invite.help')}
        />
        <Form form={form} layout="vertical" onFinish={sendInvitation}>
          <Form.Item
            name="email"
            label={t('seats.invite.email')}
            normalize={trimEmail}
            rules={[
              { required: true, message: t('common.required') },
              { type: 'email', message: t('common.emailInvalid') },
            ]}
          >
            <Input type="email" autoComplete="off" />
          </Form.Item>
          <Form.Item name="whatsappRoleId" label={t('seats.role')} hidden={!roles}>
            <Select options={roleOptions} />
          </Form.Item>
          <Form.Item name="locale" label={t('seats.invite.locale')}>
            <Select options={[{ value: 'en', label: 'English' }, { value: 'zh', label: '中文' }]} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};

export default SeatManagement;
