export default function AdSense() {
  const origin = process.env.INCOMETALLY_ADSENSE_ORIGIN;
  if (!origin) return null;

  // Keep the tag in the head for Google's consent flow and Auto ads.
  // The same prerendered page can also be served on Vercel deployment aliases.
  return (
    <script
      dangerouslySetInnerHTML={{
        __html: `{
  if (location.origin === ${JSON.stringify(origin)}) {
    const tag = document.createElement('script');
    tag.async = true;
    tag.crossOrigin = 'anonymous';
    tag.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-2980943706375055';
    document.currentScript.after(tag);
  }
}`,
      }}
    />
  );
}
