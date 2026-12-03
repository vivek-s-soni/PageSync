import React, { useState } from 'react';
import { ArrowRight, Eye, EyeOff, FileText, Lock, Mail, User } from 'lucide-react';
import HalftoneBackground from './HalftoneBackground.jsx';

const USERS_STORAGE_KEY = 'pagesync_users_v1';

function readStoredUsers() {
  try {
    const raw = localStorage.getItem(USERS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveStoredUsers(users) {
  localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(users));
}

export default function AuthPage({ onAuthenticated }) {
  const [mode, setMode] = useState('login'); // 'login' | 'signup'
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setError('');
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');

    const trimmedEmail = email.trim().toLowerCase();
    const trimmedName = name.trim();

    if (mode === 'signup' && !trimmedName) {
      setError('Please enter your full name.');
      return;
    }

    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    if (!password || password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    const users = readStoredUsers();

    if (mode === 'signup') {
      if (users.some((u) => u.email === trimmedEmail)) {
        setError('An account with this email already exists. Please sign in.');
        return;
      }

      const newUser = {
        id: `usr_${Date.now()}`,
        name: trimmedName,
        email: trimmedEmail,
        password,
        createdAt: new Date().toISOString(),
      };
      saveStoredUsers([...users, newUser]);
      onAuthenticated({ id: newUser.id, name: newUser.name, email: newUser.email });
      return;
    }

    // Login mode
    const matched = users.find((u) => u.email === trimmedEmail && u.password === password);
    if (matched) {
      onAuthenticated({ id: matched.id, name: matched.name, email: matched.email });
      return;
    }

    // Allow built-in demo credentials for quick evaluation
    if (trimmedEmail === 'reviewer@pagesync.dev' && password === 'demo1234') {
      onAuthenticated({
        id: 'usr_demo',
        name: 'Document Reviewer',
        email: 'reviewer@pagesync.dev',
      });
      return;
    }

    setError('Invalid email or password. Try signing up or using the demo account.');
  };

  const handleDemoLogin = () => {
    onAuthenticated({
      id: 'usr_demo',
      name: 'Document Reviewer',
      email: 'reviewer@pagesync.dev',
    });
  };

  return (
    <div className="auth-shell">
      <HalftoneBackground />

      <div className="auth-topbar">
        <div className="auth-pill-brand">
          <span className="auth-pill-icon" aria-hidden="true">
            P
          </span>
          <span>PageSync</span>
          <span className="auth-pill-divider" />
          <span className="auth-pill-tag">DOCX Studio</span>
        </div>
      </div>

      <main className="auth-center">
        <section className="auth-card" aria-label={mode === 'login' ? 'Sign In' : 'Create Account'}>
          <div className="auth-card-header">
            <div className="auth-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                className={`auth-tab ${mode === 'login' ? 'active' : ''}`}
                onClick={() => switchMode('login')}
              >
                Sign In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signup'}
                className={`auth-tab ${mode === 'signup' ? 'active' : ''}`}
                onClick={() => switchMode('signup')}
              >
                Sign Up
              </button>
            </div>

            <h1 className="auth-title">
              {mode === 'login' ? 'Welcome back' : 'Create your account'}
            </h1>
            <p className="auth-subtitle">
              {mode === 'login'
                ? 'Sign in to edit, review, and inspect DOCX documents.'
                : 'Start collaborating on Word documents and comment threads.'}
            </p>
          </div>

          {error && (
            <div className="auth-error" role="alert">
              {error}
            </div>
          )}

          <form className="auth-form" onSubmit={handleSubmit} noValidate>
            {mode === 'signup' && (
              <label className="auth-field">
                <span>Full Name</span>
                <div className="auth-input-wrap">
                  <User size={15} className="auth-input-icon" />
                  <input
                    type="text"
                    placeholder="Vivek Soni"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    autoComplete="name"
                  />
                </div>
              </label>
            )}

            <label className="auth-field">
              <span>Email</span>
              <div className="auth-input-wrap">
                <Mail size={15} className="auth-input-icon" />
                <input
                  type="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                />
              </div>
            </label>

            <label className="auth-field">
              <span>Password</span>
              <div className="auth-input-wrap">
                <Lock size={15} className="auth-input-icon" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  placeholder="At least 6 characters"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                />
                <button
                  type="button"
                  className="auth-eye-btn"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </label>

            <button type="submit" className="auth-submit-btn">
              <span>{mode === 'login' ? 'Sign In' : 'Create Account'}</span>
              <ArrowRight size={16} />
            </button>
          </form>

          <div className="auth-footer">
            <button type="button" className="auth-demo-btn" onClick={handleDemoLogin}>
              Continue as Demo Reviewer
            </button>
            <p className="auth-hint">
              {mode === 'login' ? "Don't have an account?" : 'Already have an account?'}{' '}
              <button
                type="button"
                className="auth-link-btn"
                onClick={() => switchMode(mode === 'login' ? 'signup' : 'login')}
              >
                {mode === 'login' ? 'Sign up' : 'Sign in'}
              </button>
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
