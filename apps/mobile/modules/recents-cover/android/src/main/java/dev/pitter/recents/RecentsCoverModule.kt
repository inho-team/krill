package dev.pitter.recents

import android.app.Activity
import android.os.Build
import android.view.WindowManager
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** 앱 전환 화면에 앱의 내용이 보이지 않게 한다. JS가 덮개를 그리는 것은 시스템이 화면을 찍은 뒤라 늦다. */
class RecentsCoverModule : Module() {
  private var covered = false

  override fun definition() = ModuleDefinition {
    Name("RecentsCover")

    AsyncFunction("setCovered") { on: Boolean ->
      covered = on
      appContext.currentActivity?.let(::apply)
    }.runOnQueue(Queues.MAIN)

    // 액티비티가 새로 만들어지면 설정이 사라진다.
    OnActivityEntersForeground { appContext.currentActivity?.let(::apply) }
  }

  private fun apply(activity: Activity) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      activity.setRecentsScreenshotEnabled(!covered)
      return
    }
    // Android 12까지는 앱 전환 화면만 가리는 방법이 없다. 화면 캡처도 함께 막힌다.
    val flag = WindowManager.LayoutParams.FLAG_SECURE
    if (covered) activity.window.addFlags(flag) else activity.window.clearFlags(flag)
  }
}
