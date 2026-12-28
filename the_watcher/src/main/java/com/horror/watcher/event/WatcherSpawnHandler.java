package com.horror.watcher.event;

import com.horror.watcher.WatcherMod;
import com.horror.watcher.entity.WatcherEntity;
import com.horror.watcher.registry.ModEntities;
import net.minecraft.core.BlockPos;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.phys.Vec3;
import net.minecraftforge.event.TickEvent;
import net.minecraftforge.eventbus.api.SubscribeEvent;
import net.minecraftforge.fml.common.Mod;

@Mod.EventBusSubscriber(modid = WatcherMod.MODID)
public final class WatcherSpawnHandler {
    @SubscribeEvent
    public static void onPlayerTick(TickEvent.PlayerTickEvent event) {
        if (event.phase != TickEvent.Phase.END
                || event.player.level().isClientSide
                || !(event.player.level() instanceof ServerLevel level)) return;

        Player player = event.player;
        long now = level.getGameTime();
        long nextCheck = player.getPersistentData().getLong("watcher_next_check");
        if (now < nextCheck) return;
        player.getPersistentData().putLong("watcher_next_check", now + 600L);

        if (level.getDayTime() < 24000L || player.isCreative() || player.isSpectator()) return;

        long timeOfDay = level.getDayTime() % 24000L;
        boolean night = timeOfDay >= 13000L && timeOfDay <= 23000L;
        boolean cave = player.getY() < 40.0D;
        if (!night && !cave) return;
        if (level.getMaxLocalRawBrightness(player.blockPosition()) > 7) return;

        // Keep the encounter solitary when another player is nearby.
        for (Player other : level.players()) {
            if (other != player && other.isAlive() && other.distanceToSqr(player) < 900.0D) return;
        }

        if (!level.getEntitiesOfClass(WatcherEntity.class, player.getBoundingBox().inflate(48.0D)).isEmpty()) return;
        if (level.random.nextFloat() >= 0.10F) return;

        Vec3 behind = player.position().subtract(player.getLookAngle().normalize().scale(10 + level.random.nextInt(6)));
        BlockPos spawnPos = BlockPos.containing(behind.x, player.getY(), behind.z);
        if (!level.getBlockState(spawnPos).isAir()
                || !level.getBlockState(spawnPos.above()).isAir()
                || !level.getBlockState(spawnPos.below()).isSolid()) return;

        WatcherEntity watcher = ModEntities.WATCHER.get().create(level);
        if (watcher == null) return;
        watcher.moveTo(spawnPos.getX() + 0.5D, spawnPos.getY(), spawnPos.getZ() + 0.5D, player.getYRot(), 0.0F);
        level.addFreshEntity(watcher);
    }

    private WatcherSpawnHandler() {}
}
