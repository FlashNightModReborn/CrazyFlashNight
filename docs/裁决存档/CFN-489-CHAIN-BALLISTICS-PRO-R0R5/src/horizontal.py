"""Narrow source comparator for HorizontalShotCoverage; not its full runtime."""
import math

def count_between(n,band_low,band_high,low,high):
    """Source countBetween arithmetic. Discrete single-pellet tests are independent."""
    if high<=band_low or low>=band_high:return 0.0
    overlap=min(high,band_high)-max(low,band_low)
    return (1 if low<=band_low else 0)+(1 if high>=band_high else 0)+(n-2)*overlap/(band_high-band_low)

def kinetic_cover(count,n,distance,speed):
    tau=distance/(speed+10)
    if tau>6:count=count/(1+0.09*(tau-6))
    return max(1,min(n,count))

def report():
    cases=[]
    for n in (5,12,64):
        actual=[-20+40*i/(n-1) for i in range(n)]
        for low,high in ((-25,25),(-5,5),(3,7),(-20,-19.9),(19.9,20)):
            estimate=count_between(n,-20,20,low,high)
            discrete=sum(low<=v<=high for v in actual)
            cases.append({'n':n,'band':[-20,20],'target_normal_window':[low,high],
                'source_estimate':estimate,'discrete_center_count':discrete,
                'difference':estimate-discrete})
    curves=[{'distance':d,'speed':50,'n':12,'source_cover_before_rounding':kinetic_cover(12,12,d,50)}
            for d in (150,300,450,900)]
    return {'evidence':'OFFLINE_SOURCE_ARITHMETIC_ONLY','cases':cases,'kinetic_curves':curves,
        'dispatch':[
            {'group':'existing_horizontal_shotgun','shotCoverage':True,'shotgun':True,'horizontalPierce':False,'polygon':False,'path':'shotgun dedicated'},
            {'group':'existing_horizontal_pierce','shotCoverage':True,'shotgun':False,'horizontalPierce':True,'polygon':False,'path':'horizontal dedicated'},
            {'group':'vertical_only_assign_shotCoverage','shotCoverage':True,'shotgun':False,'horizontalPierce':False,'polygon':False,'path':'generic AABB overlapRatio=1'}],
        'decision':'Reuse frame sampling/query-window separation and batch projection; do not attach the field alone or copy coeval-band density into delayed births.',
        'limits':['Covers countBetween and kinetic arithmetic, not whole horizontal collision/damage.',
                  'No conclusion on production horizontal error rate.',
                  'Existing 13/27 and slow-residence/overshoot assertions remain in production, native regression NOT_RUN.'],
        'source':'HorizontalShotCoverage.as:42-171; BulletQueueProcessor.as:3313-3359,3569-3686',
        'native':'NOT_RUN'}
