export function Maintenance() {
  return (
    <div className="min-h-full flex items-center justify-center p-4">
      <div className="max-w-sm text-center flex flex-col gap-2">
        <h1 className="text-xl font-semibold">Under maintenance</h1>
        <p className="text-base text-ink-2">Trading and account changes are paused while the platform is updated. Please check back shortly.</p>
      </div>
    </div>
  );
}
