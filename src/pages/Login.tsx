import React, { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Loader2, AlertCircle, Eye, EyeOff, Siren } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useAuth } from "@/contexts/AuthContext";
import { useDrillStatus } from "@/hooks/useDrillStatus";

const Login: React.FC = () => {
  const navigate = useNavigate();
  const { login, isLoading } = useAuth();
  const isDevMode = import.meta.env.DEV;
  const isApiAuthEnabled = Boolean(import.meta.env.VITE_API_URL);
  const { activeDrill, isCheckInEnabled } = useDrillStatus();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [requiresMfa, setRequiresMfa] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    try {
      await login(email, password, requiresMfa ? mfaCode : undefined);
      setRequiresMfa(false);
      setMfaCode("");
      navigate("/");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Login failed";
      if (message === "MFA code required") {
        setRequiresMfa(true);
        setError("MFA code required. Enter the code from your MFA tooling.");
        return;
      }

      setError(message);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 p-4">
      <Card className="w-full max-w-md shadow-2xl border-slate-700 bg-slate-800">
        <CardHeader className="space-y-2">
          <CardTitle className="text-2xl text-white">Safety Guardian</CardTitle>
          <CardDescription className="text-slate-400">Sign in to your account</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <Alert variant="destructive" className="bg-red-950 border-red-700">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription className="text-red-200">{error}</AlertDescription>
              </Alert>
            )}

            <div className="space-y-2">
              <Label htmlFor="email" className="text-slate-200">
                Email
              </Label>
              <Input
                id="email"
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={isLoading}
                className="bg-slate-700 border-slate-600 text-white placeholder:text-slate-400"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="password" className="text-slate-200">
                Password
              </Label>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={isLoading}
                  className="bg-slate-700 border-slate-600 text-white placeholder:text-slate-400 pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-3 text-slate-400 hover:text-slate-300"
                  disabled={isLoading}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {requiresMfa && (
              <div className="space-y-2">
                <Label htmlFor="mfa-code" className="text-slate-200">
                  MFA Code
                </Label>
                <Input
                  id="mfa-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="Enter 6-digit code"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  disabled={isLoading}
                  className="bg-slate-700 border-slate-600 text-white placeholder:text-slate-400"
                />
              </div>
            )}

            <Button
              type="submit"
              disabled={isLoading}
              className="w-full bg-blue-600 hover:bg-blue-700 text-white"
            >
              {isLoading ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Signing in...
                </>
              ) : (
                requiresMfa ? "Verify MFA & Sign In" : "Sign In"
              )}
            </Button>

            <div className="relative my-6">
              <div className="absolute inset-0 flex items-center">
                <span className="w-full border-t border-slate-600" />
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-slate-800 px-2 text-slate-400">Or</span>
              </div>
            </div>

            <p className="text-center text-sm text-slate-400">
              Don't have an account?{" "}
              <Link
                to="/register"
                className="text-blue-400 hover:text-blue-300 font-semibold"
              >
                Sign up
              </Link>
            </p>
          </form>

          {isCheckInEnabled && activeDrill ? (
            <div className="mt-6 p-4 bg-amber-900/50 rounded-lg border border-amber-700">
              <Link
                to="/safety-checkin"
                className="flex items-center justify-center gap-2 text-amber-200 hover:text-amber-100 font-semibold"
              >
                <Siren className="w-4 h-4" />
                Safety Check-In (No Login Required)
              </Link>
              <p className="text-xs text-amber-300/70 mt-1 text-center">
                Emergency drill in progress — check in now
              </p>
            </div>
          ) : (
            <div className="mt-6 p-4 bg-slate-700/50 rounded-lg border border-slate-600">
              <div className="flex items-center justify-center gap-2 text-slate-500 font-semibold">
                <Siren className="w-4 h-4" />
                Safety Check-In
              </div>
              <p className="text-xs text-slate-500 mt-1 text-center">
                Available only during an active drill
              </p>
            </div>
          )}

          {isDevMode ? (
            <div className="mt-4 p-4 bg-slate-700 rounded-lg border border-slate-600">
              <p className="text-xs text-slate-300 mb-2">
                <span className="font-semibold">Development mode only: default system accounts</span>
              </p>
              {isApiAuthEnabled ? (
                <>
                  <p className="text-xs text-slate-400">Admin: admin@safeguard.local / ChangeMe123!</p>
                  <p className="text-xs text-slate-400">All seeded users default to: ChangeMe123!</p>
                </>
              ) : (
                <>
                  <p className="text-xs text-slate-400">Admin: admin@safeguard.local / Admin@123</p>
                  <p className="text-xs text-slate-400">User: safety.officer@safeguard.local / User@123</p>
                </>
              )}
            </div>
          ) : (
            <div className="mt-4 p-4 bg-slate-700 rounded-lg border border-slate-600">
              <p className="text-xs text-slate-300">
                Production mode: default system accounts are disabled. Contact your system administrator for account support.
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default Login;
