import React from 'react';
import AuthLocaleSwitch from './AuthLocaleSwitch';

interface AuthPageProps {
  title: string;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  /** One line below the form, usually a link to another page. */
  footer?: React.ReactNode;
}

/** Frame of the signed-out pages: brand, language choice, title, form. */
const AuthPage: React.FC<AuthPageProps> = ({ title, subtitle, children, footer }) => (
  <main className="auth-page">
    <div className="auth-page__panel">
      <div className="auth-page__top">
        <span className="auth-page__brand">
          <img src="/logo.svg" alt="" width={28} height={28} />
          WA Pro
        </span>
        <AuthLocaleSwitch />
      </div>
      <div className="auth-page__heading">
        <h1>{title}</h1>
        {subtitle && <div className="auth-page__subtitle">{subtitle}</div>}
      </div>
      {children}
      {footer && <div className="auth-page__footer">{footer}</div>}
    </div>
  </main>
);

export default AuthPage;
