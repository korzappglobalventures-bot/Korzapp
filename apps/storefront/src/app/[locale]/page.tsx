import { redirect } from "next/navigation";

// The storefront home is not built yet (M2). Send visitors to sign-in so the shell is usable.
export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  redirect(locale === "hi" ? "/hi/login" : "/login");
}
