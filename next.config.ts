import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      // App Routes (Masking /portal)
      { source: '/auth/callback', destination: '/portal/auth/callback' },
      { source: '/dashboard/auth/callback', destination: '/portal/auth/callback' },
      { source: '/auth/:path*', destination: '/portal/auth/:path*' },
      { source: '/login', destination: '/portal/login' },
      { source: '/signup', destination: '/portal/signup' },
      { source: '/signup-success', destination: '/portal/signup-success' },
      { source: '/dashboard', destination: '/portal/dashboard' },
      { source: '/activity', destination: '/portal/activity' },
      { source: '/followup', destination: '/portal/followup' },
      { source: '/settings', destination: '/portal/settings' },
      { source: '/customer', destination: '/portal/customer' },
      { source: '/campaign', destination: '/portal/campaign' },
      { source: '/campaign/:path*', destination: '/portal/campaign/:path*' },
      { source: '/users/:path*', destination: '/portal/users/:path*' },
      { source: '/organization', destination: '/portal/organization' },
      { source: '/organization/:path*', destination: '/portal/organization/:path*' },
      { source: '/team', destination: '/portal/team' },
      { source: '/team/:path*', destination: '/portal/team/:path*' },
      { source: '/pending', destination: '/portal/pending' },
      { source: '/rejected', destination: '/portal/rejected' },
      { source: '/suspended', destination: '/portal/suspended' },
      { source: '/hold', destination: '/portal/hold' },
      { source: '/profile-completion', destination: '/portal/profile-completion' },
      { source: '/call-sessions', destination: '/portal/call-sessions' },
      { source: '/system-logs', destination: '/portal/system-logs' },
      { source: '/system-logs/:path*', destination: '/portal/system-logs/:path*' },
      { source: '/workflow', destination: '/portal/workflow' },
      { source: '/workflow/:path*', destination: '/portal/workflow/:path*' },
      { source: '/instagram-dm', destination: '/portal/instagram-dm' },
      { source: '/instagram-dm/:path*', destination: '/portal/instagram-dm/:path*' },
      { source: '/spreadsheets', destination: '/portal/spreadsheets' },
      { source: '/spreadsheets/:path*', destination: '/portal/spreadsheets/:path*' },
      { source: '/boards', destination: '/portal/boards' },
      { source: '/boards/:path*', destination: '/portal/boards/:path*' },
      { source: '/sketchbook', destination: '/portal/boards' },
      { source: '/sketchbook/:path*', destination: '/portal/boards/:path*' },
      { source: '/webhook/:orgId/:webhookId*', destination: '/api/webhook/:orgId/:webhookId*' },
      { source: '/webhook/org/:id*', destination: '/api/webhook/org/:id*' },
      // Reverse Proxy Supabase to mask supabase.co domain in browser
      {
        source: '/backend-api/:path*',
        destination: `${process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://qcglmkmhqvmkugaqvqih.supabase.co'}/:path*`,
      },
    ];
  },
};

export default nextConfig;
