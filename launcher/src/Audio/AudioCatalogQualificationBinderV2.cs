using System;
using System.Threading.Tasks;
using CF7Launcher.Guardian;

namespace CF7Launcher.Audio
{
    /// <summary>
    /// Closes the native-initialized -> catalog-qualified -> audio-ready barrier.
    /// Qualification runs outside the native owner; completion is accepted only for
    /// the exact session/ready/device/capability tuple captured by the coordinator.
    /// </summary>
    internal static class AudioCatalogQualificationBinderV2
    {
        internal static bool Configure(MusicCatalog catalog)
        {
            return Configure(
                catalog,
                AudioEngine.ConfigureCatalogQualificationHook,
                (request, accepted) => AudioEngine.CompleteCatalogQualification(
                    request.AudioSessionId,
                    request.AudioReadyGeneration,
                    request.DeviceGeneration,
                    request.CapabilityDigest,
                    accepted));
        }

        internal static bool Configure(
            MusicCatalog catalog,
            Func<AudioCatalogQualificationHookV2, bool> configure,
            Action<AudioCatalogQualificationRequestV2, bool> complete)
        {
            if (catalog == null) throw new ArgumentNullException("catalog");
            if (configure == null) throw new ArgumentNullException("configure");
            if (complete == null) throw new ArgumentNullException("complete");
            // Ordinary file changes own only MusicCatalog's revision/admission
            // barrier. Rebuilding audio here interrupts healthy BGM and resets the
            // AS2 source identity. Initial/device recovery still uses this hook.
            return configure(request => BeginQualification(catalog, request, complete));
        }

        private static void BeginQualification(
            MusicCatalog catalog,
            AudioCatalogQualificationRequestV2 request,
            Action<AudioCatalogQualificationRequestV2, bool> complete)
        {
            Task refresh;
            try
            {
                request.CancellationToken.ThrowIfCancellationRequested();
                refresh = catalog.RequalifyForCapabilityChangeAsync();
            }
            catch (Exception ex)
            {
                LogFailure(ex);
                Complete(request, false, complete);
                return;
            }

            if (refresh == null)
            {
                Complete(request, false, complete);
                return;
            }

            _ = CompleteWhenCurrentAsync(catalog, request, refresh, complete);
        }

        private static async Task CompleteWhenCurrentAsync(
            MusicCatalog catalog,
            AudioCatalogQualificationRequestV2 request,
            Task refresh,
            Action<AudioCatalogQualificationRequestV2, bool> complete)
        {
            bool accepted = false;
            try
            {
                while (true)
                {
                    Exception failure = null;
                    try { await refresh.ConfigureAwait(false); }
                    catch (Exception ex) { failure = ex; }
                    request.CancellationToken.ThrowIfCancellationRequested();
                    Task current = catalog.WaitForCurrentQualificationAsync();
                    if (!ReferenceEquals(current, refresh))
                    {
                        // A watcher refresh may supersede initial/recovery work.
                        // Follow that existing pass; never start a retry or let an
                        // obsolete cancellation fail the current native tuple.
                        refresh = current;
                        continue;
                    }
                    if (failure != null) throw failure;
                    MusicCatalogProjectionV2 projection = catalog.GetProjectionV2();
                    current = catalog.WaitForCurrentQualificationAsync();
                    if (!ReferenceEquals(current, refresh))
                    {
                        refresh = current;
                        continue;
                    }
                    accepted = projection != null &&
                        projection.Qualification != null &&
                        projection.Qualification.IsCompleteForCapability(
                            request.CapabilityDigest);
                    break;
                }
            }
            catch (Exception ex) { LogFailure(ex); }
            Complete(request, accepted, complete);
        }

        private static void Complete(
            AudioCatalogQualificationRequestV2 request,
            bool accepted,
            Action<AudioCatalogQualificationRequestV2, bool> complete)
        {
            try
            {
                complete(request, accepted);
            }
            catch (Exception ex)
            {
                LogFailure(ex);
            }
        }

        private static void LogFailure(Exception ex)
        {
            LogManager.Log(
                "[AudioV2] catalog qualification barrier failed: " +
                (ex == null ? "unknown" : ex.GetType().Name));
        }
    }
}
