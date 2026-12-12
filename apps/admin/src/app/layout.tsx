import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Adzunova Operations Portal',
  description: 'Restricted staff access gateway for Adzunova.',
  icons: {
    icon: '/favicon/logo/favicon-32x32.png',
    apple: '/favicon/logo/apple-touch-icon.png',
  },
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
    },
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
