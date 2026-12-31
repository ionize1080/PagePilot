"""Version guidance is simulated; this is not a Word 2010 execution test."""
import asyncio
import importlib.util
from pathlib import Path
spec=importlib.util.spec_from_file_location('bridge',Path(__file__).resolve().parents[1]/'bridge/server.py')
bridge=importlib.util.module_from_spec(spec);spec.loader.exec_module(bridge)
async def main():
    for major,mode,opened,protected in [(14,12,True,False),(14,14,True,False),(15,14,True,False),(15,15,True,False),(16,14,True,False),(16,15,True,False),(16,65535,True,False),(16,0,False,False),(16,15,True,True)]:
        environment=dict(wordVersion=str(major),majorVersion=major,documentOpen=opened,protectedDocument=protected,compatibilityMode=mode)
        bridge.host=lambda action,**kw:environment
        result=await bridge.pagepilot_capabilities()
        catalog={t['name']:t for t in result['tools']}
        assert len(catalog)==141 and 'pagepilot_view' in catalog and 'pagepilot_replace_batch' in catalog
        assert catalog['add_digital_signature']['status']=='limited'
        features=result["objectEditing"]
        assert features["drawingCandidate"] == (major>=14 and mode>=12 and opened and not protected)
        assert features["checkboxControls"]==(mode>=14)
        assert features["repeatingSectionControls"]==(major>=15 and mode>=15)
        assert features["controlColorAndAppearance"]==(major>=15 and mode>=15)
        assert features["commentThreads"]==(major>=15)
        if major==14:
            assert all(catalog[n]['status']=='unavailable' for n in ['word_live_reply_to_comment','word_live_resolve_comment'])
        elif opened and not protected:
            assert catalog['word_live_reply_to_comment']['status']=='available'
        if not opened or protected:
            assert catalog['pagepilot_edit_objects']['status']=='conditional'
        print('PASS capability matrix',major,mode,opened,protected)
    upstream={t['name'] for t in result['tools'] if not t['name'].startswith('pagepilot_')}
    assert len(upstream)==120
    print('PASS all 120 upstream tools retained')
asyncio.run(main())
