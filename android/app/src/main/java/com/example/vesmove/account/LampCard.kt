package com.example.vesmove.account

import android.content.Context
import android.util.AttributeSet
import android.graphics.*
import android.widget.LinearLayout

/** Dibujo de la lámpara del acceso de la portada, detrás de los controles nativos. */
class LampCard(context: Context, attrs: AttributeSet): LinearLayout(context,attrs) {
    private val tones = intArrayOf(0xff70f4e6.toInt(),0xffffcc7c.toInt(),0xffbc9fff.toInt(),0xffff96ce.toInt(),0xff50657d.toInt())
    private var current=0
    private val brush=Paint(Paint.ANTI_ALIAS_FLAG)
    init { setWillNotDraw(false) }
    fun change() { current=(current+1)%tones.size; invalidate() }
    override fun onDraw(canvas:Canvas) {
        val d=resources.displayMetrics.density
        val w=width.toFloat()
        val h=height.toFloat()
        val bounds=RectF(d,d,w-d,h-d)
        val frame=Path().apply {addRoundRect(bounds,20*d,20*d,Path.Direction.CW)}
        val tone=tones[current]
        canvas.save()
        canvas.clipPath(frame)
        brush.style=Paint.Style.FILL
        brush.shader=LinearGradient(0f,0f,w,h,0xff142a43.toInt(),0xff08182e.toInt(),Shader.TileMode.CLAMP)
        canvas.drawRect(bounds,brush)
        val x=w-73*d
        val y=62*d
        val cone=Path().apply {
            moveTo(x-33*d,y)
            lineTo(x+33*d,y)
            lineTo(w*.76f,h)
            lineTo(-w*.12f,h)
            close()
        }
        brush.shader=LinearGradient(0f,y,0f,h,(tone and 0xffffff) or 0x76000000,
            (tone and 0xffffff) or 0x14000000,Shader.TileMode.CLAMP)
        canvas.drawPath(cone,brush)
        canvas.translate(x,y)
        canvas.scale(d,d)
        brush.shader=RadialGradient(-10f,-35f,48f,0xff49667c.toInt(),0xff122536.toInt(),Shader.TileMode.CLAMP)
        canvas.drawRoundRect(-33f,-33f,33f,1f,15f,15f,brush)
        brush.shader=null
        brush.color=tone
        brush.strokeWidth=1.6f
        canvas.drawOval(-31f,-3f,31f,3f,brush)
        canvas.drawLine(20f,0f,20f,18f,brush)
        canvas.drawCircle(20f,19f,7f,brush)
        brush.color=0xff091727.toInt()
        canvas.drawCircle(20f,19f,5.5f,brush)
        canvas.restore()
        brush.style=Paint.Style.STROKE
        brush.strokeWidth=d
        brush.color=tone
        canvas.drawPath(frame,brush)
        super.onDraw(canvas)
    }
}
