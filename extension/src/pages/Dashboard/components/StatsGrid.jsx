import React from 'react';
import { Users, MessageCircle, Activity, CheckCircle } from 'lucide-react';
import StatCard from './StatCard';

const StatsGrid = ({ t, stats, loading, onNavigate }) => (
  <div className="grid grid-cols-4 gap-4 mb-6">
    <StatCard
      icon={Users}
      title={t('totalContacts')}
      value={stats.contacts}
      iconBgClass="bg-wa-green"
      iconTextClass="text-wa-green"
      loading={loading}
      onClick={() => onNavigate('contacts')}
    />
    <StatCard
      icon={MessageCircle}
      title={t('messageTemplates')}
      value={stats.messages}
      iconBgClass="bg-blue-500"
      iconTextClass="text-blue-500"
      loading={loading}
      onClick={() => onNavigate('message-templates')}
    />
    <StatCard
      icon={Activity}
      title={t('activeCampaigns')}
      value={stats.activeCampaigns}
      iconBgClass="bg-orange-500"
      iconTextClass="text-orange-500"
      loading={loading}
      onClick={() => onNavigate('stats-history')}
    />
    <StatCard
      icon={CheckCircle}
      title={t('completedCampaigns')}
      value={stats.completedCampaigns}
      iconBgClass="bg-green-500"
      iconTextClass="text-green-500"
      loading={loading}
      onClick={() => onNavigate('stats-history')}
    />
  </div>
);

export default StatsGrid;
