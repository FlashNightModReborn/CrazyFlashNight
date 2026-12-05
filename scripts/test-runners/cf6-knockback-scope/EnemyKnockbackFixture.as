_root.敌人函数.被击移动 = function(移动方向, 速度, 摩擦力) {
    if (this.免疫击退) return;
    this.移动钝感硬直(_root.钝感硬直时间);
    org.flashNight.arki.spatial.move.Mover.beginEnemyHitMove(this,移动方向,速度,摩擦力);
};
