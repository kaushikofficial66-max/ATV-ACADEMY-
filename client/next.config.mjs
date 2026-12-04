/** The API this site talks to, e.g. https://api.antarikshtv.com/api/v1 */
const API_URL = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api/v1').replace(/\/+$/, '');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactCompiler: true,

  // Lets the dev server be opened from a phone on the same Wi-Fi (http://192.168.1.6:3000).
  allowedDevOrigins: ['192.168.1.14'],

  // This site is the learners' portal: customers arrive from the password email, so there is no
  // public marketing site. The old public URLs all lead to the login page.
  async redirects() {
    return [
      { source: '/', destination: '/login', permanent: false },
      { source: '/courses', destination: '/login', permanent: false },
      { source: '/courses/:path*', destination: '/login', permanent: false },
      { source: '/tutors', destination: '/login', permanent: false },
      { source: '/tutors/:path*', destination: '/login', permanent: false },
      { source: '/pages/about-us', destination: '/login', permanent: false },
      { source: '/register', destination: '/login', permanent: false }
    ];
  },

  // Personal class links in emails / WhatsApp (https://academy.antarikshtv.com/join/m12-...) are served by the API,
  // which sends the person into the class. The address bar keeps this site's address.
  async rewrites() {
    return [{ source: '/join/:token', destination: `${API_URL}/join/:token` }];
  }
};

export default nextConfig;
