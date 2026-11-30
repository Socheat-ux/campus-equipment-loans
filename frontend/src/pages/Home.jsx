import { useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth/AuthContext.jsx";
import { ErrorText } from "../auth/AuthUI.jsx";
import BrandLogo from "../components/BrandLogo.jsx";
import UserProfileMenu from "../components/UserProfileMenu.jsx";

// Header shared by every signed-in page: put <AppHeader /> at the top of new pages.
export function AppHeader() {
  const { user, logout } = useAuth();
  const [error, setError] = useState("");

  async function out() {
    setError("");
    try {
      await logout();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <header className="app-header">
      <div>
        <BrandLogo className="brand-logo-left" />
        <p className="brand-sub brand-left">Campus Equipment Loans</p>
      </div>
      <div className="who">
        <UserProfileMenu user={user} onLogout={out} />
      </div>
      <ErrorText>{error}</ErrorText>
    </header>
  );
}

export default function Home() {
  const { user } = useAuth();
  return (
    <>
      <AppHeader />
      <main className="app-main">
        <h1>Welcome, {user.fullName}</h1>
        <p className="subtitle">The equipment catalogue and borrowing requests will appear here.</p>
        {user.role === "admin" && (
          <p>
            <Link to="/equipment">Manage equipment</Link>
          </p>
        )}
      </main>
    </>
  );
}
