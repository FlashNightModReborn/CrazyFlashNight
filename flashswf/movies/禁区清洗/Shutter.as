// 24 号外门。通道轴沿世界 X 通向画面左侧，深度轴在门面上投成右上斜线。
// v 是从门楣向下的高度。所有横向门缝、门槛和卷帘都引用同一截面。
function hkGateY(x:Number,v:Number):Number {
    return 102+v-x*.52;
}
function hkGatePlane(p:Array):Array {
    var out:Array=[];
    for(var i:Number=0;i<p.length;i+=2)out.push(p[i],hkGateY(p[i],p[i+1]));
    return out;
}
function hkGateFace(g:MovieClip,c:Number,p:Array,w:Number):Void {
    hkPlate(g,1,c,hkGatePlane(p),w);
}
function hkGateLine(g:MovieClip,c:Number,alpha:Number,w:Number,p:Array):Void {
    hkSeam(g,1,c,alpha,w,hkGatePlane(p));
}
function hkBoltHead(g:MovieClip,x:Number,y:Number):Void {
    hkBezel(g,x,y,2.8,2.9,0x10161C,92);
    hkBezel(g,x-.4,y-.5,1.8,1.8,0x515858,94);
    hkSeam(g,1,0xA7A48E,84,.8,[x-1,y-1.4,x+.7,y-1.4]);
}
// 有厚度的门前地台贴着道路展开。脚点范围内只有地坪，没有新台阶或碰撞面。
function hkApron(g:MovieClip):Void {
    hkPlate(g,1,0x292D30,[-10,281,183,280,265,322,327,363,343,388,222,452,-12,456],1.5);
    hkPlate(g,1,0x484B4B,[-10,281,167,281,264,323,337,386,219,445,-10,450],1);
    hkPlate(g,1,0x585B58,[0,363,152,286,245,323,110,399,0,399],.7);
    hkPlate(g,1,0x41464A,[0,407,115,404,251,328,282,351,141,430,0,432],1.3);
    hkPlate(g,1,0x525556,[148,430,285,354,315,381,192,444,130,445],.7);
    hkSeam(g,1,0x93927C,50,1.5,[0,399,112,398,244,325]);
    hkSeam(g,1,0x777F81,83,1.7,[147,430,287,353]);
    hkSeam(g,1,0x121C22,86,3,[4,443,210,440,321,380]);
    hkSeam(g,1,0x75746D,92,1.5,[0,448,216,445,333,383]);
    hkPlate(g,1,0x35393A,[0,380,84,378,218,309,234,318,93,391,0,391],.6);
    for(var i:Number=0;i<11;i++){
        var x:Number=83+13*i,y:Number=379-i*6.8;
        hkPlate(g,1,0xAB8551,[x,y,x+7,y-3.7,x+9,y+6,x+2,y+9],0);
    }
    for(i=0;i<5;i++){
        x=21+32*i;y=440-i*.5;
        hkSeam(g,1,0x9B9B8B,53,1.3,[x,y,x+9,y]);
    }
    // 嵌入式路灯、排水格和沿通道方向的车辙。
    for(i=0;i<13;i++){
        x=151+i*10.5;y=425-i*5.86;
        hkSeam(g,1,0x252C30,91,4.6,[x,y,x+13,y+1.4]);
        hkSeam(g,1,0x888572,84,1,[x+3,y+2,x+14,y+3]);
    }
    for(i=0;i<19;i++){
        x=4+i*12;y=416-Math.max(0,i-5)*4.12;
        hkSeam(g,1,0x22262B,23,2.6,[x,y,x+8,y+1.1]);
    }
    // 路面的裂纹和车辙越过接缝，淡化独立台块的轮廓。
    for(i=0;i<12;i++){
        x=18+24*i;y=424-Math.max(0,i-5)*7.9+Math.sin(i*70)*12;
        hkSeam(g,1,0x22292C,38,1.6,[x,y,x+8+i%5,y-1]);
        hkSeam(g,1,0x8D8A7C,44,1,[x+4,y+1,x+15+i%5,y]);
    }
    hkSeam(g,1,0x242B2C,91,1.8,[21,456,15,439,23,432,27,415,42,403,41,399]);
    hkSeam(g,1,0xA8A18A,53,1.1,[23,455,17,439,25,433,29,414,42,405]);
    hkSeam(g,1,0x242B2C,86,1.2,[22,433,31,432,37,434,58,428]);
    hkSeam(g,1,0x24292B,79,2,[246,410,269,391,279,394,288,378,298,372,289,360]);
    hkDust(g,306,393,45,7,0x1B1E20,23,6);
    hkDust(g,168,332,138,13,0x111921,32,4);
    hkDust(g,226,324,77,12,0x0B1116,62,8);
    hkDust(g,265,328,66,9,0x1B1E20,41,9);
    hkSeam(g,1,0x202629,71,1.5,[207,446,215,438,234,431,229,426,239,418]);
    hkSeam(g,1,0xA09278,59,1,[217,439,235,432,231,426]);
}
// 门打开时能看到左侧走廊本身。墙根、检修灯和横向地缝延续室内 24 区的冷青色调。
function hkTunnel(g:MovieClip):Void {
    hkApron(g);
    hkGateFace(g,0x0D181D,[-8,-4,156,-4,156,270,-8,270],1.4);
    hkPlate(g,1,0x14232B,[-2,105,150,105,150,275,-2,275],1);
    hkPlate(g,1,0x1B333D,[-2,132,144,132,144,250,-2,250],1.3);
    for(var i:Number=0;i<4;i++){
        var x:Number=-36+i*55;
        hkPlate(g,1,0x233B42,[x,140,x+48,140,x+48,239,x,239],1.6);
        hkPlate(g,1,0x13272E,[x+5,154,x+40,154,x+40,221,x+35,228,x+5,228],1.3);
        hkSeam(g,1,0x39606B,93,1.3,[x+7,226,x+35,226,x+41,219,x+41,154]);
        for(var j:Number=0;j<5;j++){
            hkSeam(g,1,0x385053,71,1.4,[x+11,165+j*5,x+33,165+j*5]);
        }
        hkSeam(g,1,0x5192A1,86,2,[x-1,146,x-1,232]);
        hkSeam(g,1,0x76D4DD,80,1,[x,146,x,232]);
    }
    hkPlate(g,1,0x122026,[-4,109,153,109,153,141,-4,141],2);
    for(i=0;i<4;i++)hkSeam(g,1,0x3A555A,62,1.4,[-2,116+i*6,137,116+i*6]);
    for(i=0;i<2;i++){
        x=i*84+17;
        hkPlate(g,1,0x192B32,[x,100,x+12,100,x+12,252,x+18,271,x-9,271,x,240],2);
        hkSeam(g,1,0x48707A,85,1.5,[x+1,114,x+1,240,x-7,267]);
        hkSeam(g,1,0x0C1A1E,85,3,[x+5,146,x+5,224]);
        hkBoltHead(g,x+6,235);
    }
    // 延续室内 M-01 旁的向左标线。开门和破门后都看得到。
    hkPlate(g,1,0x152D35,[29,209,39,199,94,199,102,207,102,238,29,238],1.6);
    hkPlate(g,1,0x23424A,[32,210,40,202,93,202,99,208,99,235,32,235],1);
    hkSeam(g,1,0x4C7F87,82,1.3,[33,210,41,203,93,203,98,207]);
    for(i=0;i<3;i++){
        x=43+i*16;
        hkPlate(g,1,0x73ABAE,[x+8,211,x+15,211,x+7,220,x+15,229,x+8,229,x,220],0);
    }
    hkSeam(g,1,0x101D24,92,3.2,[0,146,12,138,31,138,56,149,76,149,91,139,107,139]);
    hkSeam(g,1,0x426773,87,1.1,[0,145,12,137,31,137,56,148,76,148,91,138,107,138]);
    hkPlate(g,1,0x1A3035,[-6,263,148,263,148,294,-6,374],1);
    hkPlate(g,1,0x294950,[-5,278,140,278,140,296,-5,373],0);
    hkPlate(g,1,0x233A43,[-4,304,123,304,-4,370],0);
    hkSeam(g,1,0x78D7E0,76,2.5,[0,264,124,264]);
    for(i=0;i<7;i++){
        x=i*18;
        hkPlate(g,1,0x475A52,[x,250,x+10,250,x+17,259,x+7,259],0);
    }
    for(i=0;i<4;i++){
        var z:Number=283+i*23;
        var r:Number=(360-z)/.52;
        hkSeam(g,1,0x0C1B23,91,2,[0,z,r,z]);
        hkSeam(g,1,0x477078,95,.9,[0,z+2,r-4,z+2]);
    }
    hkSeam(g,1,0x122630,86,1.6,[68,269,29,351]);
    hkSeam(g,1,0x5292A0,75,.9,[69,269,33,346]);
    hkSeam(g,1,0x17272B,79,2,[120,270,102,307]);
    hkSeam(g,1,0xAE9666,77,2.1,[-3,318,89,318]);
    hkIon(g,40,266,141,85,.3);
    hkSeam(g,1,0x6FB4BE,65,2.4,[0,297,99,297]);
    hkSeam(g,1,0x7DA2A7,42,1.1,[0,342,34,342]);
    hkIon(g,77,125,105,42,.27);
    hkSeam(g,1,0x81DBE2,93,3.5,[40,124,85,124]);
    hkSeam(g,1,0xDEF5E2,90,1.1,[43,123,84,123]);
    hkSeam(g,1,0x28525B,95,7,[-1,273,137,273]);
    hkSeam(g,1,0x66B6BF,78,1.3,[-1,270,123,270]);
    // 暗侧墙与顶棚的等距横梁，越过门面后继续向左。
    hkPlate(g,1,0x101B20,[0,102,157,16,157,101,0,108],1);
    for(i=0;i<5;i++){
        var u:Number=27+i*17;
        hkSeam(g,1,0x293A40,81,2,[(108-u)/.52,u,137,u]);
    }
    hkPlate(g,1,0x131D25,[113,42,151,24,151,290,111,309,111,279,119,265,119,74],2);
    hkSeam(g,1,0x446371,87,1.3,[114,51,121,74,121,264,112,276]);
    for(i=0;i<3;i++){
        z=104+57*i;
        hkSeam(g,1,0x425C60,72,2.5,[123,z,144,z]);
        hkBoltHead(g,129,z+7);
    }
    hkGateFace(g,0x1B252A,[-5,246,141,246,148,265,-5,265],1.5);
    hkGateLine(g,0x587478,93,1.4,[-5,249,140,249]);
    hkGateLine(g,0x859BA1,66,2.1,[-4,262,144,262]);
    for(i=0;i<12;i++){
        x=3+12*i;
        hkGateLine(g,0x3B484D,80,3,[x,254,x+5,258]);
    }
    g.cacheAsBitmap=true;
}

// 卷帘在同一个斜截面上下移动，闭合端压在门槛的深槽中。
function hkGateLeaf(g:MovieClip):Void {
    hkGateFace(g,0x18242C,[-8,-4,150,-4,150,268,-8,268],1.4);
    for(var i:Number=0;i<7;i++){
        var v:Number=1+i*34;
        hkGateFace(g,i%2==1?0x424C55:0x414D56,[-6,v,128,v,137,v+6,137,v+29,131,v+33,-6,v+33],1.4);
        hkGateFace(g,0x303B45,[-7,v+9,94,v+9,100,v+14,100,v+26,-7,v+26],0);
        hkGateLine(g,0x9CA59D,80,1.2,[-3,v+1,128,v+1,136,v+6]);
        hkGateLine(g,0x202934,94,1.6,[-4,v+26,99,v+26,99,v+14,94,v+9,-4,v+9]);
        hkGateLine(g,0x6B7579,91,1.2,[-3,v+28,100,v+28]);
        hkGateLine(g,0x181F27,94,2,[-2,v+32,96,v+32]);
        for(var j:Number=0;j<3;j++){
            var ax:Number=11+40*j;
            hkBezel(g,ax,hkGateY(ax,v+5),2,1.8,0x111E25,99);
            hkBezel(g,ax-.2,hkGateY(ax,v+4.5),1,.8,0x888D85,93);
        }
    }
    hkGateFace(g,0x343D45,[90,-3,106,-3,106,88,117,99,117,166,106,177,106,243,90,243,90,170,98,162,98,111,90,103],1.5);
    hkGateLine(g,0x8B9698,86,1.4,[91,2,91,103,99,111,99,162,91,170,91,232]);
    hkGateFace(g,0x202931,[-5,92,71,92,91,109,91,165,77,179,-5,179],2);
    hkGateFace(g,0x4B575D,[-4,96,70,96,87,110,87,163,76,175,-4,175],1.2);
    hkGateFace(g,0x303940,[-6,103,66,103,80,115,80,161,72,168,-5,168],1.4);
    hkGateLine(g,0x9DA397,81,1.5,[-1,97,70,97,86,111]);
    hkGateLine(g,0x798385,69,1.2,[-1,169,71,169,80,162]);
    for(i=0;i<2;i++){
        var x:Number=4+i*30;
        hkGateFace(g,0xC89549,[x,118,x+13,118,x+28,135,x+13,154,x,154,x+14,135],0);
        hkGateLine(g,0xF5D097,86,1,[x,118,x+13,118,x+28,135]);
        hkGateLine(g,0x241D1B,93,1.2,[x+1,154,x+13,154,x+28,135]);
    }
    hkGateFace(g,0x181F27,[94,111,117,111,121,118,121,151,116,158,94,158],1.6);
    for(i=0;i<6;i++)hkGateLine(g,0x535F62,83,2.2,[98,118+6*i,116,118+6*i]);
    hkGateFace(g,0x171F26,[-6,236,126,236,137,241,137,267,-6,267],1.4);
    hkGateLine(g,0x788689,94,2,[-2,239,127,239]);
    for(i=-1;i<7;i++){
        x=21*i;
        hkGateFace(g,0xC08C47,[x,243,x+11,243,x+3,257,x-8,257],0);
    }
    hkGateLine(g,0x5C6B70,95,2.4,[-3,260,129,260]);
    hkGateLine(g,0x0B151B,100,4,[-3,266,128,266]);
    hkGateLine(g,0x1B252C,94,1.6,[7,42,22,60,18,67,30,77]);
    hkGateLine(g,0x898B82,85,1,[10,42,24,60,20,67,31,77]);
    hkGateLine(g,0xADB19E,75,1,[45,218,65,211,68,214,83,206]);
    g.cacheAsBitmap=true;
}
// 门号钉在沿路的混凝土端墙上。破门后仍可从室内出口对上 24。
function hkGateNumber(g:MovieClip,x:Number,y:Number):Void {
    hkPlate(g,1,0x161D20,[x-8,y-6,x+55,y-6,x+55,y+33,x-8,y+33],1.6);
    hkPlate(g,1,0x2E3539,[x-6,y-4,x+53,y-4,x+53,y+31,x-6,y+31],.9);
    var c:Number=0xBBBAA6;
    hkPlate(g,1,c,[x,y,x+21,y,x+21,y+15,x+6,y+15,x+6,y+21,x+21,y+21,x+21,y+26,x,y+26,x,y+10,x+15,y+10,x+15,y+5,x,y+5],0);
    hkPlate(g,1,c,[x+29,y,x+35,y,x+30,y+14,x+39,y+14,x+39,y,x+45,y,x+45,y+14,x+48,y+14,x+48,y+19,x+45,y+19,x+45,y+26,x+39,y+26,x+39,y+19,x+23,y+19],0);
    hkSeam(g,1,0x293237,89,1.2,[x-1,y+3,x+49,y+3]);
    hkSeam(g,1,0x293237,89,1,[x-1,y+17,x+49,y+17]);
}
function hkGateFrame(g:MovieClip):Void {
    // 远侧厚墙始终承托门机。远端竖轨与倾斜过梁在同一截面相接。
    hkPlate(g,1,0x141E24,[123,-10,241,-10,256,15,256,52,246,58,246,152,234,163,237,274,257,299,262,324,137,326,122,302],2.6);
    hkPlate(g,1,0x383C3D,[152,15,240,14,242,150,231,159,231,281,211,289,155,289],2);
    hkPlate(g,1,0x594F43,[213,14,239,14,241,148,229,155,233,284,215,284,210,243,213,184,220,165,216,153,220,119],1.3);
    hkSeam(g,1,0xCCAC78,90,2,[240,109,241,147,230,155,234,274,242,286]);
    hkSeam(g,1,0x897C65,81,1,[217,130,218,152,222,166,215,185,212,243,215,272]);
    hkPlate(g,1,0x2E383E,[155,11,205,10,205,275,159,275],1);
    hkPlate(g,1,0x181F27,[157,54,198,54,198,279,157,279],2);
    hkPlate(g,1,0x343D45,[143,9,158,14,158,278,164,300,139,302,139,39],1);
    hkSeam(g,1,0x828983,83,1.8,[154,68,154,279,164,302]);
    hkSeam(g,1,0x0A1218,90,4.5,[147,72,147,288]);
    for(var j:Number=0;j<5;j++){
        var z:Number=102+j*39;
        hkPlate(g,1,0x202427,[162,z,195,z,195,z+37,162,z+37],.8);
        for(var t:Number=0;t<2;t++){
            var w:Number=z+2+t*18;
            hkPlate(g,1,0xB78642,[163,w,176,w,194,w+15,181,w+15],0);
        }
        hkBoltHead(g,210,z+5);
        hkSeam(g,1,0xACA18B,51,1.3,[221,z+13,229,z+13]);
    }
    hkPlate(g,1,0x41494B,[156,168,203,168,203,229,196,236,156,236],1.7);
    hkPlate(g,1,0x1A2329,[161,175,197,175,197,211,161,211],1.3);
    for(j=0;j<7;j++){
        z=178+4.5*j;
        hkSeam(g,1,0x465053,85,2.3,[164,z,195,z]);
        hkSeam(g,1,0x77817D,55,.8,[166,z-1,194,z-1]);
    }
    hkPlate(g,1,0x161F24,[159,215,198,215,198,227,162,227,159,222],1.1);
    hkGateNumber(g,166,125);
    hkPlate(g,1,0x363D43,[124,16,143,17,143,287,139,299,126,304],1.6);
    hkSeam(g,1,0x71848C,92,1.8,[127,55,127,296]);
    hkSeam(g,1,0x111A21,98,4.1,[132,51,132,298]);
    for(j=0;j<6;j++){
        z=51+j*43;
        hkPlate(g,1,0x212930,[118,z+6,140,z-5.44,146,z-1,146,z+15.56,124,z+27,118,z+22],1.4);
        hkSeam(g,1,0x68747A,96,1.5,[119,z+7,139,z-3.4,144,z+.6]);
        hkBoltHead(g,138,z+8);
    }
    // 外墙脚和地坪压边，不把墙底放在可行走路径上。
    hkPlate(g,1,0x1B2126,[122,300,146,276,217,276,235,298,254,304,260,325,127,326,116,317],2);
    hkPlate(g,1,0x4F5150,[121,302,148,278,215,278,233,300,252,306,255,317,216,315,201,299,154,299,144,318,118,317],1.5);
    hkSeam(g,1,0xA69C80,90,1.8,[122,301,148,279,215,279,233,301,251,307]);
    hkSeam(g,1,0x777974,80,1.8,[145,317,155,299,201,299,215,315]);
    hkPlate(g,1,0x363B3B,[153,318,159,304,199,304,209,318],1.3);
    for(j=0;j<3;j++)hkBoltHead(g,154+j*27,288);
    hkBoltHead(g,169,312);hkBoltHead(g,194,312);
    // 屋檐转角。横贯画面的顶面连到背后的电缆和远端外挑罩。
    hkPlate(g,1,0x20272D,[-8,-12,240,-12,255,16,255,52,246,56,157,56,130,39.4,-9,111.68],2.6);
    hkPlate(g,1,0x41494B,[-6,-15,239,-15,253,17,252,34,149,34,129,23,-6,94],1.6);
    hkPlate(g,1,0x313B3F,[-5,-6,148,-6,130,12,-5,82],1.6);
    hkSeam(g,1,0x7E857C,90,1.5,[0,79,130,11,145,-5]);
    hkGateFace(g,0x20282C,[-5,-53,129,-53,129,-27,-5,-27],1.7);
    // 格栅属于门面。横边与门槛同斜率，叶片竖边与导轨平行。
    for(j=0;j<14;j++){
        var x:Number=3+j*9;
        hkGateFace(g,0x394349,[x,-50,x+4,-50,x+4,-30,x,-30],.55);
        hkGateLine(g,0x657174,64,.7,[x+.5,-49,x+.5,-31]);
    }
    hkGateLine(g,0x77807B,74,1.4,[-2,-52,128,-52]);
    hkGateLine(g,0x111B22,94,1.5,[-2,-28,128,-28]);
    hkGateFace(g,0x313B40,[-5,-24,128,-24,128,-9,-5,-9],1.5);
    hkGateLine(g,0x798077,83,1.3,[-4,-22,127,-22]);
    hkGateLine(g,0x12181D,96,5,[-4,-1,124,-1]);
    hkGateLine(g,0x69706C,89,1,[-4,6,122,6]);
    for(j=0;j<4;j++){
        x=6+35*j;hkBoltHead(g,x,hkGateY(x,-15));
    }
    for(j=0;j<4;j++)hkBoltHead(g,146+30*j,10);
    hkSeam(g,1,0x232C31,98,2,[160,-7,160,15,170,21,237,21]);
    hkSeam(g,1,0x9B9D8F,63,1.5,[161,-7,161,14,171,20,237,20]);
    g.cacheAsBitmap=true;
}
// 突出墙体的门机罩。最右的端板是破门光第一个接触的可见表面。
function hkGateVisor(g:MovieClip):Void {
    hkPlate(g,1,0x111B22,[114,25,248,25,268,44,278,59,278,95,266,105,214,105,208,114,154,114,132,98,130,66,113,54],2.6);
    hkPlate(g,1,0x424B4E,[116,27,245,27,264,45,274,59,246,62,231,51,137,51,116,40],1.6);
    hkPlate(g,1,0x303B43,[131,52,230,52,243,64,260,64,260,97,195,97,186,105,153,105,132,90],1.6);
    hkPlate(g,1,0x171F24,[148,57,227,57,232,64,232,91,150,91,144,84,144,62],1.5);
    hkPlate(g,1,0x434F54,[149,63,225,63,228,69,228,87,151,87,148,84],1.3);
    hkPlate(g,1,0x212B2E,[153,67,221,67,225,72,225,82,154,82],1);
    hkPlate(g,1,0x685949,[260,60,275,60,277,91,265,101,259,98],1.1);
    hkSeam(g,1,0xE1B775,99,1.9,[275,61,276,91,265,100]);
    hkSeam(g,1,0x93978A,87,1.7,[118,28,245,28,261,43]);
    hkSeam(g,1,0x0E191E,96,2,[116,40,138,53,230,53,242,65,251,65]);
    for(var i:Number=0;i<7;i++){
        var x:Number=147+i*12;
        hkPlate(g,1,0x171F25,[x,32,x+9,32,x+3,46,x-6,46],0);
        hkSeam(g,1,0x636D6D,84,1.3,[x+8,32,x+2,46]);
    }
    for(i=0;i<3;i++)hkBoltHead(g,239+i*8,43+i*6);
    hkBoltHead(g,268,70);hkBoltHead(g,141,37);
    hkSeam(g,1,0x636C69,80,2.1,[146,95,155,101,185,101,192,95,253,95]);
    hkSeam(g,1,0x9E865B,81,1.3,[249,74,249,88]);
    g.cacheAsBitmap=true;
}
// 外载影片在初始深度停一帧才参加世界排序。门和地台直接放在本图的底图容器里，
// 从第一帧起就在人脚下。只借一个空的子深度，不改底图位图或世界排序。
function hkGateBuild():Void {
    var floor:MovieClip=this._parent.deadbody,base:MovieClip;
    if(floor!=undefined && floor.layers!=undefined && floor.hkGate==undefined){
        base=floor.createEmptyMovieClip("hkGate",Math.max(3,floor.getNextHighestDepth()));
    }
    if(base!=undefined){
        this.hkGate=base;
        this.hkGateOwner={};
        base.__dzGateOwner=this.hkGateOwner;
        base._x=-floor._x;base._y=-floor._y;
    }else{
        // 没有烘焙底图时等实例就位，再走自身的子层。
        if(this.hkRoom!=6)return;
        base=this.createEmptyMovieClip("hkGate",1);base._y=1;
    }
    hkTunnel(base.createEmptyMovieClip("tunnel",0));
    var leaf:MovieClip=base.createEmptyMovieClip("leaf",1);
    hkGateLeaf(leaf);
    var mask:MovieClip=base.createEmptyMovieClip("aperture",2);
    hkGateFace(mask,0xFFFFFF,[-4,0,128,0,128,268,-4,268],0);
    leaf.setMask(mask);leaf._y=-268;
    hkGateFrame(base.createEmptyMovieClip("frame",3));
    hkGateVisor(base.createEmptyMovieClip("visor",4));
    base.createEmptyMovieClip("signal",5);
    base.createEmptyMovieClip("debris",6);
    base.createEmptyMovieClip("dust",7);
    this.createEmptyMovieClip("hkGateFlash",9);
}
function hkReleaseGate():Void {
    var gate:MovieClip=this.hkGate;
    if(this.hkGateOwner!=undefined && gate.__dzGateOwner===this.hkGateOwner){
        gate._visible=false;gate.removeMovieClip();
    }
    this.hkGateOwner=undefined;
    this.hkGate=undefined;
}
function hkGateLamp(k:Number):Void {
    var s:MovieClip=this.hkGate.signal;s.clear();
    var locked:Boolean=k>=35;
    var c:Number=locked?0xFF3E25:0xF6AB49;
    var f:Number=locked ? .86 : .66+.34*Math.cos(k*.59);
    hkLight(s,189,75,52,c,58*f);
    hkSeam(s,1,c,100*f,6,[158,75,219,75]);
    hkSeam(s,1,0xFFF3CD,96*f,1.9,[159,74,217,74]);
    hkLight(s,178,221,31,c,66*f);
    hkSeam(s,1,c,95*f,4,[163,221,194,221]);
    hkSeam(s,1,0xFFE6C7,91*f,1.5,[164,220,192,220]);
    hkLight(s,52,hkGateY(52,0),42,c,55*f);
    hkGateLine(s,c,96*f,4,[13,0,88,0]);
    hkGateLine(s,0xFFF4D6,92*f,1.4,[15,-1,86,-1]);
    if(locked){
        hkLight(s,57,hkGateY(57,266),54,0xF6472A,33);
        hkGateLine(s,0xEF532C,91,2,[-3,265,118,265]);
    }
}

function hkDoorShard(g:MovieClip,x:Number,y:Number,angle:Number,s:Number,striped:Boolean):Void {
    var dx:Number=Math.cos(angle)*s,dy:Number=Math.sin(angle)*s;
    var r:Number=striped?35:25;
    var h:Number=striped?9:7;
    var x1:Number=x-r*dx,y1:Number=y-r*dy;
    var x2:Number=x+r*dx,y2:Number=y+r*dy;
    hkBand(g,x1,y1,x2,y2,h*s+2,h*s+1,0x111A23,100);
    hkBand(g,x1,y1,x2,y2,h*s,h*s-1,0x4C565D,100);
    hkSeam(g,1,0xABB0A0,88,1.6,[x1+h*dy,y1-h*dx,x2+h*dy,y2-h*dx]);
    hkSeam(g,1,0x282D32,100,2,[x1-h*dy,y1+h*dx,x2-h*dy,y2+h*dx]);
    if(striped){
        hkBand(g,x1,y1,x2,y2,6*s,6*s,0x26292A,100);
        for(var j:Number=-1;j<=1;j++){
            var u:Number=x+20*dx*j,v:Number=y+20*dy*j;
            hkBand(g,u-5*dx-5*dy,v-5*dy+5*dx,u+5*dx+5*dy,v+5*dy-5*dx,4*s,4*s,0xD59E49,100);
        }
    }else{
        hkBand(g,x1,y1,x2,y2,2*s,2*s,0x212D36,100);
        hkBezel(g,x+18*dx,y+18*dy,2,2,0xC28B5B,100);
    }
}

// 门机露出焦黑断面，门缝留出连续的横向通道。墙脚与门号没有跟着消失。
function hkGateRuin(g:MovieClip):Void {
    hkPlate(g,1,0x151D22,[101,41,126,22,219,23,246,33,241,49,260,59,232,67,251,77,224,94,201,91,183,112,172,96,133,126,111,96,118,77,98,69],1.8);
    hkPlate(g,1,0x242E31,[145,35,209,30,235,41,220,47,231,54,207,61,192,54,177,81,140,82,150,66,122,51],1.6);
    hkSeam(g,1,0x070E14,97,6,[141,67,184,67,209,49,226,51,246,44]);
    hkSeam(g,1,0x4A4F4A,92,2,[145,70,183,70,209,52,227,54,244,47]);
    hkSeam(g,1,0x945636,93,4,[219,24,245,33,239,49,258,59,231,67,249,77,223,92,201,90]);
    hkSeam(g,1,0xE39753,94,1.2,[242,46,241,49,260,59,232,67,251,77,224,94]);
    hkPlate(g,1,0x424A49,[106,42,129,21,185,22,162,38,166,48,131,46,125,64,118,58],1.6);
    hkSeam(g,1,0x7A837C,93,1.5,[107,42,129,22,181,23]);
    hkPlate(g,1,0x323C40,[119,81,130,73,159,77,153,93,167,104,135,98,127,114,118,101],1.7);
    hkSeam(g,1,0x916946,82,1.4,[122,84,131,75,155,79,149,93]);
    hkBoltHead(g,139,32);hkBoltHead(g,142,88);
    hkSeam(g,1,0x15181B,95,4,[173,63,195,88,199,103,218,116,224,144]);
    hkSeam(g,1,0x846F53,89,1.1,[174,63,196,88,200,103,219,116,225,144]);
    hkSeam(g,1,0x18191E,100,3.5,[175,68,178,82,194,96,201,111]);
    hkSeam(g,1,0x81614A,92,1,[177,68,180,82,196,96,203,111]);
    hkGateFace(g,0x172028,[-5,6,117,6,119,83,106,71,101,90,90,62,64,45,60,34,28,25,12,44,-5,35],1.5);
    hkGateFace(g,0x394650,[-5,9,101,9,106,26,94,24,104,61,77,39,59,25,48,27,29,21,14,34,-5,30],1.4);
    hkGateLine(g,0x7A8583,92,1.4,[0,11,91,11]);
    hkGateLine(g,0x9B5F3C,87,2.9,[-2,35,12,44,28,25,60,34,64,45,90,62,101,90,106,71,117,83]);
    hkGateLine(g,0xE29C65,85,1.2,[12,45,28,26,60,35,64,46,90,63]);
    hkPlate(g,1,0x20272E,[102,91,119,110,117,163,131,179,127,217,113,202,118,177,106,165,111,127],1.9);
    hkSeam(g,1,0x83593F,95,2,[103,92,112,128,107,164,119,176,114,201,127,216]);
    hkSeam(g,1,0x566168,91,3,[114,115,114,161,127,178,122,202]);
    hkPlate(g,1,0x252D32,[101,305,107,252,122,273,132,260,159,304,145,325,118,326],1.5);
    hkPlate(g,1,0x475359,[106,305,109,261,122,283,131,270,150,303,141,317,120,319],1.5);
    hkSeam(g,1,0x848779,90,1.8,[109,261,122,283,131,270,150,303]);
    hkBoltHead(g,124,306);
    for(var j:Number=0;j<8;j++){
        var x:Number=91+25*j,y:Number=340-4*(j%5);
        hkBezel(g,x,y,12,4,0x11171B,72);
        hkPlate(g,1,j%2==1?0x35393B:0x3B4347,[x-8,y,x-3,y-5-j%3,x+3,y-9,x+7,y-5,x+13,y],1);
        hkSeam(g,1,0x887E6D,84,1,[x-8,y,x-3,y-5-j%3,x+3,y-9]);
    }
    g.cacheAsBitmap=true;
}
// 中部带有方向标记的一片卷帘绕连接轴倾倒，折在墙脚，留下可辨的旧门。
function hkGateBadge(g:MovieClip,x:Number,y:Number,q:Number):Void {
    var dx:Number=39-8*q,dy:Number=-20+28*q;
    var ux:Number=-9*q,uy:Number=33-20*q;
    hkPlate(g,1,0x2D363D,[x-dx-ux,y-dy-uy,x+dx-ux,y+dy-uy,x+dx+ux,y+dy+uy,x-dx+ux,y-dy+uy],2.4);
    hkSeam(g,1,0x707A7A,96,3,[x-dx-ux+1,y-dy-uy+2,x+dx-ux-1,y+dy-uy+2,x+dx+ux-1,y+dy+uy-1]);
    hkSeam(g,1,0x131F26,96,3,[x-dx-ux+1,y-dy-uy+2,x-dx+ux+1,y-dy+uy-1,x+dx+ux-1,y+dy+uy-1]);
    for(var j:Number=0;j<2;j++){
        var u:Number=x+(j-.94)*dx*.81,v:Number=y+(j-.94)*dy*.81;
        hkBand(g,u-ux*.47,v-uy*.47,u+dx*.36,v+dy*.36,4.8-2*q,5-q,0xBF8C44,97);
        hkBand(g,u+dx*.36,v+dy*.36,u+ux*.47,v+uy*.47,5-q,4.8-2*q,0xBF8C44,97);
    }
    hkSeam(g,1,0x1B2529,93,2.2,[x+dx*.82,y+dy*.82,x+dx*.45,y+dy*.6,x+dx*.38,y+dy*.57,x+dx*.12+ux,y+dy*.3+uy]);
    hkBoltHead(g,x+dx*.84,y+dy*.84);
}
// 弯折的门轨和门下缘各自落地。末帧只留下静止残件。
function hkFragments(g:MovieClip,t:Number):Void {
    if(t<1)return;
    var s:Number=Math.min(1,(t-1)/20);
    var b:Number=Math.max(0,Math.min(1,(t-21)/8));
    var x:Number=243+43*s+18*b,y:Number=81+257*s-284*s*(1-s)-60*b*(1-b);
    hkBezel(g,x,344,21,5,0x12191E,61*s);
    hkDoorShard(g,x,y,3.43*s-.22*b,1.03,false);
    if(t<4)return;
    var a:Number=t-4;
    var h:Number=Math.min(1,a/14),q:Number=Math.min(1,a/18);
    var bounce:Number=Math.min(1,Math.max(0,(a-14)/7));
    var zx:Number=63+134*h+19*bounce;
    var zy:Number=314+20*h-207*h*(1-h)-46*bounce*(1-bounce);
    hkBezel(g,zx,340,17+18*h,3+4*h,0x10161B,26+39*h);
    hkDoorShard(g,zx,zy,-.48+3.64*h+.12*bounce,1.03,true);
    var e:Number=Math.min(1,a/12);
    hkDoorShard(g,50+39*e,158+173*e-170*e*(1-e),-.48+3.18*e,.79,false);
    var m:Number=Math.min(1,a/16);
    hkDoorShard(g,51+119*m,259+72*m-151*m*(1-m),-.47+3.08*m,1.38,false);
    var u:Number=41+101*q,v:Number=217+123*q-163*q*(1-q);
    hkBezel(g,u,351,37,7,0x10151A,49*q);
    hkGateBadge(g,u,v,q);
    if(a>15){
        for(var i:Number=0;i<10;i++){
            var fall:Number=Math.min(1,(a-15)/(6+i%4));
            var fx:Number=74+(13*i+Math.sin(i*23)*21+21)*fall;
            var fy:Number=293+(62+Math.sin(i*27)*7)*fall*fall;
            hkBezel(g,fx,354+Math.sin(i*27)*7,6,2.3,0x13191A,47*fall);
            hkPlate(g,1,i%3==1?0x515354:0x343A3B,[fx-5,fy,fx-1,fy-3-i%4,fx+5,fy],1);
            hkSeam(g,1,0x898479,68,.9,[fx-4,fy-1,fx-1,fy-3-i%4]);
        }
    }
    if(a>=12 && a<32){
        var d:Number=a-12;
        hkDust(g,94+4*d,345-d*.83,44+d*3.9,11+d*.55,0xB8A285,61*(1-d/20),7);
    }
}
