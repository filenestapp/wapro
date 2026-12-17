import React, { useState } from 'react';
import { Alert, Button, Form, Input, Space, Tag, Typography } from 'antd';
import { ApartmentOutlined, LockOutlined, MailOutlined, UserOutlined } from '@ant-design/icons';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useLocale } from '../contexts/LocaleContext';
import { findPlan, isPaidPlanCode, parseBillingInterval } from '../config/billingPlans';

const { Title, Text } = Typography;

interface RegisterFormValues {
  workspaceName: string;
  displayName: string;
  email: string;
  password: string;
  confirmPassword: string;
}

const RegisterPage: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { registerWorkspace } = useAuth();
  const { locale } = useLocale();

  const requestedPlan = searchParams.get('plan');
  const selectedPlan = isPaidPlanCode(requestedPlan) ? findPlan(requestedPlan) : undefined;
  const interval = parseBillingInterval(searchParams.get('interval'));

  const handleSubmit = async (values: RegisterFormValues) => {
    setLoading(true);
    setError(null);
    try {
      await registerWorkspace({
        email: values.email.trim(),
        password: values.password,
        displayName: values.displayName.trim(),
        workspaceName: values.workspaceName.trim(),
        locale: locale.startsWith('zh') ? 'zh' : 'en',
      });
      if (selectedPlan) {
        navigate(`/billing?plan=${selectedPlan.code}&interval=${interval}`, { replace: true });
      } else {
        navigate('/dashboard', { replace: true });
      }
    } catch (err: any) {
      setError(err?.message || 'Could not create your workspace. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-page__panel">
        <Space direction="vertical" size="large" style={{ width: '100%' }}>
          <div className="auth-page__heading">
            <span className="auth-page__brand-mark">WA</span>
            <Title level={2} style={{ marginBottom: 6 }}>
              Create your WAPro workspace
            </Title>
            <Text type="secondary">
              Includes a 14-day Pro trial on new workspaces. Switch or upgrade anytime.
            </Text>
            {selectedPlan && (
              <Tag color="purple" style={{ marginInlineEnd: 0 }}>
                Selected plan: {selectedPlan.name} ({interval === 'year' ? 'yearly' : 'monthly'})
              </Tag>
            )}
          </div>

          {error && (
            <Alert message={error} type="error" showIcon closable onClose={() => setError(null)} />
          )}

          <Form<RegisterFormValues> name="register" layout="vertical" onFinish={handleSubmit} requiredMark={false}>
            <Form.Item
              name="workspaceName"
              label="Workspace name"
              rules={[{ required: true, whitespace: true, message: 'Please enter a workspace name' }]}
            >
              <Input prefix={<ApartmentOutlined />} placeholder="e.g. Acme Sales" size="large" autoComplete="organization" />
            </Form.Item>

            <Form.Item
              name="displayName"
              label="Your name"
              rules={[{ required: true, whitespace: true, message: 'Please enter your name' }]}
            >
              <Input prefix={<UserOutlined />} placeholder="Your full name" size="large" autoComplete="name" />
            </Form.Item>

            <Form.Item
              name="email"
              label="Work email"
              rules={[
                { required: true, message: 'Please enter your email' },
                { type: 'email', message: 'Please enter a valid email address' },
              ]}
            >
              <Input prefix={<MailOutlined />} placeholder="you@company.com" size="large" autoComplete="email" />
            </Form.Item>

            <Form.Item
              name="password"
              label="Password"
              rules={[
                { required: true, message: 'Please choose a password' },
                { min: 8, message: 'Password must be at least 8 characters' },
              ]}
              hasFeedback
            >
              <Input.Password prefix={<LockOutlined />} placeholder="At least 8 characters" size="large" autoComplete="new-password" />
            </Form.Item>

            <Form.Item
              name="confirmPassword"
              label="Confirm password"
              dependencies={['password']}
              hasFeedback
              rules={[
                { required: true, message: 'Please confirm your password' },
                ({ getFieldValue }) => ({
                  validator(_, value) {
                    if (!value || getFieldValue('password') === value) return Promise.resolve();
                    return Promise.reject(new Error('Passwords do not match'));
                  },
                }),
              ]}
            >
              <Input.Password prefix={<LockOutlined />} placeholder="Repeat your password" size="large" autoComplete="new-password" />
            </Form.Item>

            <Form.Item style={{ marginBottom: 8 }}>
              <Button type="primary" htmlType="submit" loading={loading} size="large" style={{ width: '100%', height: 48 }}>
                Create workspace
              </Button>
            </Form.Item>
          </Form>

          <Text type="secondary" style={{ textAlign: 'center', display: 'block' }}>
            Already have a workspace? <Link to="/login">Sign in</Link>
          </Text>
        </Space>
      </div>
    </div>
  );
};

export default RegisterPage;
