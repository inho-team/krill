package dev.pitter.recents

import android.app.Activity
import android.os.Build
import android.view.WindowManager
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Keeps the app's content out of the app switcher. A cover drawn by JS comes too late, after the system has captured the screen. */
class RecentsCoverModule : Module() {
  private var covered = false

  override fun definition() = ModuleDefinition {
    Name("RecentsCover")

    AsyncFunction("setCovered") { on: Boolean ->
      covered = on
      appContext.currentActivity?.let(::apply)
    }.runOnQueue(Queues.MAIN)

    // The setting is lost when the activity is recreated.
    OnActivityEntersForeground { appContext.currentActivity?.let(::apply) }
  }

  private fun apply(activity: Activity) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      activity.setRecentsScreenshotEnabled(!covered)
      return
    }
    // Up to Android 12 there is no way to hide only the app switcher preview. Screenshots are blocked as well.
    val flag = WindowManager.LayoutParams.FLAG_SECURE
    if (covered) activity.window.addFlags(flag) else activity.window.clearFlags(flag)
  }
}
