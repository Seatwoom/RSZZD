import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import App from './App.js';
import Login from './pages/Login.js';
import Register from './pages/Register.js';
import Dashboard from './pages/Dashboard.js';
import Files from './pages/Files.js';
import FileDetail from './pages/FileDetail.js';
import Notes from './pages/Notes.js';
import AdminDashboard from './pages/AdminDashboard.js';
import AuditLog from './pages/AuditLog.js';
import AdminUsers from './pages/AdminUsers.js';
import JobsInspector from './pages/JobsInspector.js';
import Settings from './pages/Settings.js';
import OAuthCallback from './pages/OAuthCallback.js';
import Help from './pages/Help.js';
import { useAuth } from './store/auth.js';
import './index.css';

function RequireAdmin({ children }: { children: React.ReactNode }) {
  const user = useAuth(s => s.user);
  if (!user) return null;
  if (user.role !== 'ADMIN') return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/login"          element={<Login />} />
        <Route path="/register"       element={<Register />} />
        <Route path="/oauth-callback" element={<OAuthCallback />} />
        <Route path="/" element={<App />}>
          <Route index                element={<Navigate to="/dashboard" replace />} />
          <Route path="dashboard"     element={<Dashboard />} />
          <Route path="files"         element={<Files />} />
          <Route path="files/:manifestId" element={<FileDetail />} />
          <Route path="notes"         element={<Notes />} />
          <Route path="audit"         element={<AuditLog />} />
          <Route path="settings"      element={<Settings />} />
          <Route path="help"          element={<Help />} />
          <Route path="cluster"       element={<RequireAdmin><AdminDashboard /></RequireAdmin>} />
          <Route path="admin/jobs"    element={<RequireAdmin><JobsInspector /></RequireAdmin>} />
          <Route path="admin/users"   element={<RequireAdmin><AdminUsers /></RequireAdmin>} />
        </Route>
      </Routes>
    </BrowserRouter>
  </React.StrictMode>
);
