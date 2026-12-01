export default function Privacy() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-12">
      <a href="/" className="font-mono text-xs text-teal-300 hover:underline">
        ← EnderChest
      </a>
      <article className="panel mt-4 rounded-xl p-6 text-sm leading-relaxed text-slate-300 [&_h2]:mt-6 [&_h2]:mb-2 [&_h2]:font-pixel [&_h2]:text-white [&_li]:ml-5 [&_li]:list-disc">
        <h1 className="font-pixel text-2xl text-white">Privacy</h1>
        <p className="mt-3">EnderChest is built to move your files without needing to know who you are.</p>

        <h2>What we store</h2>
        <ul>
          <li>The files, notes and messages you put in a chest, until you delete them or the chest expires.</li>
          <li>Chest codes and passwords only as one-way hashes. We cannot see your code.</li>
          <li>In end-to-end encrypted chests, file names, contents, notes and chat are encrypted on your device. We only see sizes and times.</li>
          <li>For each device in a chest: a name (like “Android · Chrome”), country, and when it was last seen.</li>
        </ul>

        <h2>Usage statistics</h2>
        <p>
          To run and protect the service we record actions such as opening a chest, uploading and downloading, with the time, an anonymous random
          visitor ID, your approximate location (your device's time zone, or country and city where the host provides them), device type and browser. IP addresses are stored only
          as irreversible hashes. These records are deleted automatically after 90 days. We don’t use advertising or third-party trackers.
        </p>

        <h2>Accounts (optional)</h2>
        <p>If you sign in with Google to save chests, we store your account ID and email address so we can list your saved chests.</p>

        <h2>Deletion</h2>
        <ul>
          <li>Chests are deleted automatically after the idle period you choose (default 7 days).</li>
          <li>Deleted files stay in the chest’s trash for 24 hours, then are erased.</li>
          <li>The owner can delete a chest and everything in it at any time from Settings.</li>
        </ul>

        <h2>What not to store</h2>
        <p>Please don’t use EnderChest for passwords, financial details or identity documents unless the chest is end-to-end encrypted.</p>
      </article>
    </main>
  );
}
